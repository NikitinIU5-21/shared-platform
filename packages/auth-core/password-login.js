import {createSessionToken,verifyPassword} from './index.js';
const MAX_TTL=2592000;
const dummyHash='scrypt-v1$'+'0'.repeat(32)+'$'+'0'.repeat(64);
const validId=v=>typeof v==='string' && v.length>=1 && v.length<=256 && !/[^\x21-\x7e]/.test(v);
const validLogin=v=>typeof v==='string' && v.length>=3 && v.length<=64 && !/[^a-zA-Z0-9._-]/.test(v);
const validPassword=v=>typeof v==='string' && v.length>0 && Buffer.byteLength(v)<=1024 && Buffer.from(v).toString('utf8')===v;
const validHash=v=>typeof v==='string' && v.length===107 && /^scrypt-v1\$[a-f0-9]{32}\$[a-f0-9]{64}$/.test(v);

export function createPasswordLogin({store,applicationId,ttlSeconds=86400,now=()=>Math.floor(Date.now()/1000)}) {
  if(!validId(applicationId) || !store || !['findByLogin','activatePending','commitSessionIfCurrent'].every(k=>typeof store[k]==='function')) throw new TypeError('Invalid configuration');
  if(!Number.isInteger(ttlSeconds)||ttlSeconds<60||ttlSeconds>MAX_TTL) throw new TypeError('Invalid TTL');
  return {
    async activate(subjectId,context) {
      if(context?.administratorAuthorized!==true || !validId(subjectId)) return false;
      return (await store.activatePending(applicationId,subjectId))===true;
    },
    async login(input) {
      const deny=()=>({authenticated:false});
      if(!validLogin(input?.login)||!validPassword(input?.password)) return deny();
      const login=input.login.toLowerCase();
      const account=await store.findByLogin(applicationId,login);
      const eligible=account?.applicationId===applicationId && account.login===login &&
        validId(account.subjectId) && account.status==='active' && validHash(account.passwordHash);
      const match=await verifyPassword(input.password,eligible?account.passwordHash:dummyHash);
      if(!eligible||!match) return deny();
      const createdAt=now();
      if(!Number.isSafeInteger(createdAt)||createdAt<0||createdAt>Number.MAX_SAFE_INTEGER-MAX_TTL) throw new TypeError('Invalid timestamp');
      const expiresAt=createdAt+ttlSeconds;
      const {token,digest}=createSessionToken();
      const snapshot={applicationId,subjectId:account.subjectId,login,passwordHash:account.passwordHash};
      const session={applicationId,subjectId:account.subjectId,digest,createdAt,expiresAt};
      // Store transaction locks/rechecks active account and unchanged credential, then inserts session.
      const committed=await store.commitSessionIfCurrent(snapshot,session);
      if(committed===false) return deny();
      if(committed!==true) throw new Error('Invalid store result');
      return {authenticated:true,subjectId:account.subjectId,token,expiresAt};
    }
  };
}
