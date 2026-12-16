import {randomBytes,createHash} from 'node:crypto';
const random=()=>randomBytes(32).toString('base64url');
const digest=v=>createHash('sha256').update(v,'ascii').digest('hex');
const validSecret=v=>typeof v==='string' && v.length===43 && !/[^A-Za-z0-9_-]/.test(v) && Buffer.from(v,'base64url').toString('base64url')===v;
const id=v=>typeof v==='string' && v.length>=1 && v.length<=256 && !/[^\x21-\x7e]/.test(v);
const MAX_TTL=900;
export function createOAuthBrowserBinding(){return random();}
export function createOAuthAttempts({store,applicationId,providers,ttlSeconds=300,now=()=>Math.floor(Date.now()/1000)}){
  if(!id(applicationId)||!Array.isArray(providers)||!providers.length||!providers.every(id)||
      !store||!['insert','consume'].every(k=>typeof store[k]==='function')||
      !Number.isInteger(ttlSeconds)||ttlSeconds<60||ttlSeconds>MAX_TTL) throw new TypeError('Invalid OAuth configuration');
  const enabled=new Set(providers);
  function clock(){
    const t=now();
    if(!Number.isSafeInteger(t)||t<0||t>Number.MAX_SAFE_INTEGER-MAX_TTL)throw new TypeError('Invalid timestamp');
    return t;
  }
  return {
    async begin(provider,browserBinding){
      if(!enabled.has(provider)||!validSecret(browserBinding))throw new TypeError('Invalid OAuth attempt');
      const state=random(), verifier=random(), nonce=random(), createdAt=clock(), expiresAt=createdAt+ttlSeconds;
      const challenge=createHash('sha256').update(verifier,'ascii').digest('base64url');
      // Keep verifier/nonce server-side. Never expose verifier in the authorization URL.
      const ok=await store.insert({applicationId,provider,stateDigest:digest(state),browserDigest:digest(browserBinding),verifier,nonce,createdAt,expiresAt});
      if(ok!==true)throw new Error('OAuth attempt not stored');
      return {state,codeChallenge:challenge,codeChallengeMethod:'S256',nonce,expiresAt};
    },
    async consume(provider,state,browserBinding){
      if(!enabled.has(provider)||!validSecret(state)||!validSecret(browserBinding))return null;
      const time=clock(),stateDigest=digest(state),browserDigest=digest(browserBinding);
      // Store must atomically match all fields, check expiry and delete; do not consume on mismatch.
      const r=await store.consume({applicationId,provider,stateDigest,browserDigest,now:time});
      if(!r||r.applicationId!==applicationId||r.provider!==provider||r.stateDigest!==stateDigest||
        r.browserDigest!==browserDigest||!validSecret(r.verifier)||!validSecret(r.nonce)||
        !Number.isSafeInteger(r.createdAt)||!Number.isSafeInteger(r.expiresAt)||r.createdAt<0||
        r.createdAt>time||r.expiresAt<=time||r.expiresAt-r.createdAt>MAX_TTL)return null;
      return {verifier:r.verifier,nonce:r.nonce};
    }
  };
}
