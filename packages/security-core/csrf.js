import {createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
const validId=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[^\x21-\x7e]/.test(v);
const MAX_TIME=Number.MAX_SAFE_INTEGER-3600;
function timestamp(value){if(!Number.isSafeInteger(value)||value<0||value>MAX_TIME)throw new TypeError('Invalid timestamp');return value;}
export function createCsrfProtection({applicationId,key,ttlSeconds=900,now=()=>Math.floor(Date.now()/1000)}={}){
  if(!validId(applicationId)||!Buffer.isBuffer(key)||key.length!==32||typeof now!=='function'||!Number.isInteger(ttlSeconds)||ttlSeconds<60||ttlSeconds>3600)throw new TypeError('Invalid CSRF configuration');
  const secret=Buffer.from(key);
  function clock(){return timestamp(now());}
  function signature(sessionId,issuedAt,nonce){return createHmac('sha256',secret).update(['csrf-v1',applicationId,sessionId,String(issuedAt),nonce].join('\0'),'utf8').digest('hex');}
  function verify(token,sessionId){
    if(!validId(sessionId)||typeof token!=='string'||token.length>180)return false;
    const parts=token.split('.');
    if(parts.length!==4||parts[0]!=='v1'||!/^(0|[1-9][0-9]{0,15})$/.test(parts[1])||!/^[a-f0-9]{64}$/.test(parts[2])||!/^[a-f0-9]{64}$/.test(parts[3]))return false;
    const issuedAt=Number(parts[1]);if(!Number.isSafeInteger(issuedAt)||String(issuedAt)!==parts[1])return false;
    const time=clock();if(issuedAt>time||time-issuedAt>=ttlSeconds)return false;
    return timingSafeEqual(Buffer.from(signature(sessionId,issuedAt,parts[2]),'hex'),Buffer.from(parts[3],'hex'));
  }
  return Object.freeze({
    issue(sessionId){if(!validId(sessionId))throw new TypeError('Invalid session ID');const issuedAt=clock(),nonce=randomBytes(32).toString('hex');return ['v1',String(issuedAt),nonce,signature(sessionId,issuedAt,nonce)].join('.');},
    verify,
    verifyDoubleSubmit({cookieToken,headerToken,sessionId}={}){
      if(typeof cookieToken!=='string'||typeof headerToken!=='string'||cookieToken.length!==headerToken.length||cookieToken.length>180)return false;
      return timingSafeEqual(Buffer.from(cookieToken,'utf8'),Buffer.from(headerToken,'utf8'))&&verify(headerToken,sessionId);
    }
  });
}
