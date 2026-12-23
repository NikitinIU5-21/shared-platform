import {createSessionToken,sessionTokenDigest,hashPassword} from './index.js';
const validId=v=>typeof v==='string' && v.length>=1 && v.length<=256 && !/[^\x21-\x7e]/.test(v);
const validPassword=(v,minPasswordLength)=>typeof v==='string' && Buffer.byteLength(v)<=1024 && [...v].length>=minPasswordLength && Buffer.from(v).toString('utf8')===v;
const MAX_TTL=3600;
export function createPasswordReset({store,applicationId,ttlSeconds=900,minPasswordLength=15,now=()=>Math.floor(Date.now()/1000)}) {
  if(!Number.isInteger(minPasswordLength)||minPasswordLength<8||minPasswordLength>1024) throw new TypeError('Invalid password minimum');
  if(!validId(applicationId)||!store||!['replaceReset','findReset','consumeAndReset'].every(k=>typeof store[k]==='function')) throw new TypeError('Invalid reset configuration');
  if(!Number.isInteger(ttlSeconds)||ttlSeconds<60||ttlSeconds>MAX_TTL) throw new TypeError('Invalid reset TTL');
  function clock(){
    const t=now();
    if(!Number.isSafeInteger(t)||t<0||t>Number.MAX_SAFE_INTEGER-MAX_TTL) throw new TypeError('Invalid timestamp');
    return t;
  }
  return {
    // Internal server operation only; caller authorizes recovery and delivers to verified channel.
    async issue(subjectId,context) {
      if(context?.recoveryAuthorized!==true||!validId(subjectId)) return null;
      const createdAt=clock(), expiresAt=createdAt+ttlSeconds;
      const {token,digest}=createSessionToken();
      const ok=await store.replaceReset({applicationId,subjectId,digest,createdAt,expiresAt});
      if(ok===false) return null;
      if(ok!==true) throw new Error('Invalid store result');
      return {token,expiresAt};
    },
    async redeem(input) {
      const deny=()=>({reset:false});
      let digest;
      try{digest=sessionTokenDigest(input?.token);}catch{return deny();}
      const record=await store.findReset(applicationId,digest);
      const time=clock();
      if(!record||record.applicationId!==applicationId||record.digest!==digest||!validId(record.subjectId)||
        !Number.isSafeInteger(record.createdAt)||!Number.isSafeInteger(record.expiresAt)||
        record.createdAt<0||record.createdAt>time||record.expiresAt<=time||
        record.expiresAt-record.createdAt>MAX_TTL) return deny();
      if(!validPassword(input?.newPassword,minPasswordLength)) throw new TypeError('Invalid password');
      const passwordHash=await hashPassword(input.newPassword);
      // Store rechecks expiry using its trusted clock under lock, current reset and active account.
      // Password update, consumption, invalidation of other resets and session revocation are atomic.
      const ok=await store.consumeAndReset({applicationId,subjectId:record.subjectId,digest,passwordHash,now:clock()});
      if(ok===false)return deny();
      if(ok!==true)throw new Error('Invalid store result');
      return {reset:true};
    }
  };
}
