import {createHmac} from 'node:crypto';
const validId=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[^\x21-\x7e]/.test(v);
const validScope=v=>typeof v==='string'&&/^[a-z][a-z0-9_.:-]{0,63}$/.test(v);
const validIdentity=v=>typeof v==='string'&&v.length>0&&Buffer.byteLength(v)<=512&&!/[\x00-\x1f\x7f]/.test(v)&&Buffer.from(v,'utf8').toString('utf8')===v;
const MAX_TIME=Number.MAX_SAFE_INTEGER-86400;
export function createRateLimiter({store,applicationId,lookupKey,now=()=>Math.floor(Date.now()/1000)}={}){
  if(!validId(applicationId)||!store||typeof store.increment!=='function'||!Buffer.isBuffer(lookupKey)||lookupKey.length!==32||typeof now!=='function')throw new TypeError('Invalid rate limiter configuration');
  const key=Buffer.from(lookupKey);
  return Object.freeze({
    async consume({scope,identity,limit,windowSeconds}={}){
      if(!validScope(scope)||!validIdentity(identity)||!Number.isInteger(limit)||limit<1||limit>1000000||!Number.isInteger(windowSeconds)||windowSeconds<1||windowSeconds>86400)throw new TypeError('Invalid rate limit request');
      const time=now();if(!Number.isSafeInteger(time)||time<0||time>MAX_TIME)throw new TypeError('Invalid timestamp');
      const windowStart=Math.floor(time/windowSeconds)*windowSeconds,expiresAt=windowStart+windowSeconds;
      const bucketDigest=createHmac('sha256',key).update(['rate-limit-v1',applicationId,scope,identity].join('\0'),'utf8').digest('hex');
      const count=await store.increment({applicationId,bucketDigest,windowStart,expiresAt,maxCount:limit+1});
      if(!Number.isSafeInteger(count)||count<1||count>limit+1)throw new Error('Invalid rate limit store result');
      return {allowed:count<=limit,limit,remaining:Math.max(0,limit-count),resetAt:expiresAt,retryAfterSeconds:Math.max(1,expiresAt-time)};
    }
  });
}
