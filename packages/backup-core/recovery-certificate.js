import {createHmac,timingSafeEqual} from 'node:crypto';

const HEX=/^[a-f0-9]{64}$/;
const check=ok=>{if(!ok)throw Error('Invalid backup recovery certificate configuration');};
const id=(v,max)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
const hex=v=>typeof v==='string'&&HEX.test(v);
const keys=['schemaVersion','keyId','applicationId','environment','backupId','manifestId','drillId','policyId','releaseId','releaseDigest','requiredChecks','issuedAt','expiresAt'];

function canonical(payload){return JSON.stringify(payload);}
function validPayload(p){
  return p&&typeof p==='object'&&!Array.isArray(p)
    &&Object.keys(p).length===keys.length&&keys.every((k,i)=>Object.keys(p)[i]===k)
    &&p.schemaVersion===1&&id(p.keyId,128)&&id(p.applicationId,256)&&id(p.environment,128)
    &&hex(p.backupId)&&hex(p.manifestId)&&hex(p.drillId)&&hex(p.policyId)
    &&id(p.releaseId,160)&&hex(p.releaseDigest)
    &&Array.isArray(p.requiredChecks)&&p.requiredChecks.length>=3&&p.requiredChecks.length<=64
    &&p.requiredChecks.every((v,i)=>id(v,64)&&(i===0||p.requiredChecks[i-1]<v))
    &&Number.isSafeInteger(p.issuedAt)&&Number.isSafeInteger(p.expiresAt)&&p.issuedAt>0&&p.expiresAt>p.issuedAt;
}

/**
 * HMAC certificate over a fresh, exact-manifest recovery drill and immutable app release digest.
 * Persist returned certificates in an independently protected audit store; never in Git.
 */
export function createBackupRecoveryCertificate({evidence,signingKey,keyId,ttlSeconds=86400,now=()=>Date.now()}={}){
  check(typeof evidence?.read==='function'&&typeof evidence?.isVerified==='function');
  check(Buffer.isBuffer(signingKey)&&signingKey.length>=32&&signingKey.length<=128);
  check(id(keyId,128)&&Number.isInteger(ttlSeconds)&&ttlSeconds>=60&&ttlSeconds<=31536000&&typeof now==='function');
  const key=Buffer.from(signingKey);
  const sign=payload=>createHmac('sha256',key).update(canonical(payload)).digest('hex');
  function verify(certificate,expected={}){
    try{
      const p=certificate?.payload,s=certificate?.signature;
      if(!validPayload(p)||!hex(s))return {valid:false,reason:'malformed'};
      const actual=Buffer.from(sign(p),'hex'),provided=Buffer.from(s,'hex');
      if(actual.length!==provided.length||!timingSafeEqual(actual,provided))return {valid:false,reason:'signature'};
      if(p.keyId!==keyId)return {valid:false,reason:'key-mismatch'};
      if(p.issuedAt>now()||p.expiresAt<=now())return {valid:false,reason:'expired-or-future'};
      for(const field of ['applicationId','environment','backupId','manifestId','policyId','releaseDigest']){
        if(expected[field]!==undefined&&expected[field]!==p[field])return {valid:false,reason:'scope-mismatch'};
      }
      if(expected.releaseId!==undefined&&expected.releaseId!==p.releaseId)return {valid:false,reason:'release-mismatch'};
      return {valid:true,reason:'valid',payload:{...p,requiredChecks:[...p.requiredChecks]}};
    }catch{return {valid:false,reason:'invalid'};}
  }
  async function issue(input={}){
    const scope={applicationId:input.applicationId,environment:input.environment,backupId:input.backupId,manifestId:input.manifestId};
    check(id(scope.applicationId,256)&&id(scope.environment,128)&&hex(scope.backupId)&&hex(scope.manifestId));
    check(id(input.releaseId,160)&&hex(input.releaseDigest));
    const proof=await evidence.read({...scope,actor:input.actor});
    check(proof?.restoreVerified===true&&proof.manifestId===scope.manifestId&&proof.status==='passed');
    check(hex(proof.drillId)&&hex(proof.policyId)&&Array.isArray(proof.results));
    const requiredChecks=proof.results.map(r=>r.checkId).sort();
    check(requiredChecks.length>=3&&requiredChecks.every((v,i)=>id(v,64)&&(i===0||requiredChecks[i-1]<v))&&proof.results.every(r=>r.passed===true));
    const issuedAt=now();
    check(Number.isSafeInteger(issuedAt)&&issuedAt>0);
    const payload={schemaVersion:1,keyId,applicationId:scope.applicationId,environment:scope.environment,
      backupId:scope.backupId,manifestId:scope.manifestId,drillId:proof.drillId,policyId:proof.policyId,
      releaseId:input.releaseId,releaseDigest:input.releaseDigest,requiredChecks,issuedAt,expiresAt:issuedAt+ttlSeconds*1000};
    check(validPayload(payload));
    return Object.freeze({payload:Object.freeze(payload),signature:sign(payload)});
  }
  async function isCurrent(certificate,expected={}){
    const checked=verify(certificate,expected);
    if(!checked.valid)return false;
    const p=checked.payload;
    return await evidence.isVerified({applicationId:p.applicationId,environment:p.environment,
      backupId:p.backupId,manifestId:p.manifestId,actor:expected.actor})===true;
  }
  return Object.freeze({issue,verify,isCurrent});
}
