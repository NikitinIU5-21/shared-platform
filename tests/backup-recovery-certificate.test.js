import test from 'node:test';
import assert from 'node:assert/strict';
import {createBackupRecoveryCertificate} from '../packages/backup-core/recovery-certificate.js';

const h=n=>String(n).repeat(64).slice(0,64);
const scope={applicationId:'synthetic-app',environment:'test',backupId:h(1),manifestId:h(2)};
const proof={restoreVerified:true,status:'passed',manifestId:scope.manifestId,drillId:h(3),policyId:h(4),
 results:[{checkId:'application-smoke',passed:true},{checkId:'isolated-import',passed:true},{checkId:'stream-integrity',passed:true}]};
function setup({fresh=true,time=1766100000000}={}){
 let current=fresh;const calls=[];
 const evidence={async read(input){calls.push(['read',input]);return {...proof,restoreVerified:current};},
  async isVerified(input){calls.push(['isVerified',input]);return current&&input.manifestId===scope.manifestId;}};
 const engine=createBackupRecoveryCertificate({evidence,signingKey:Buffer.alloc(32,9),keyId:'synthetic-key-v1',ttlSeconds:3600,now:()=>time});
 return {engine,calls,setCurrent:v=>current=v,time};
}
const input={...scope,releaseId:'release-2026.12.19',releaseDigest:h(5),actor:'synthetic-operator'};
test('issues a signed certificate only for fresh passed evidence and binds the exact release',async()=>{
 const f=setup(),cert=await f.engine.issue(input);
 assert.equal(f.engine.verify(cert,{...scope,releaseDigest:h(5),releaseId:input.releaseId}).valid,true);
 assert.equal(cert.payload.releaseDigest,h(5));
 assert.deepEqual(cert.payload.requiredChecks,['application-smoke','isolated-import','stream-integrity']);
 assert.equal(await f.engine.isCurrent(cert,{...scope,releaseDigest:h(5),releaseId:input.releaseId}),true);
});
test('refuses missing, failed, stale or manifest-mismatched drill evidence',async()=>{
 const stale=setup({fresh:false});
 await assert.rejects(()=>stale.engine.issue(input),/Invalid backup recovery certificate/);
 const wrong=setup();
 wrong.engine= createBackupRecoveryCertificate({evidence:{read:async()=>({...proof,manifestId:h(6)}),isVerified:async()=>false},
  signingKey:Buffer.alloc(32,9),keyId:'synthetic-key-v1'});
 await assert.rejects(()=>wrong.engine.issue(input),/Invalid backup recovery certificate/);
});
test('tampering, wrong key, release and scope mismatch fail closed',async()=>{
 const f=setup(),cert=await f.engine.issue(input);
 const changed={...cert,payload:{...cert.payload,releaseDigest:h(7)}};
 assert.equal(f.engine.verify(changed).valid,false);
 assert.equal(f.engine.verify(cert,{releaseDigest:h(7)}).valid,false);
 assert.equal(f.engine.verify(cert,{backupId:h(8)}).valid,false);
 const other=createBackupRecoveryCertificate({evidence:{read:async()=>proof,isVerified:async()=>true},signingKey:Buffer.alloc(32,8),keyId:'other-key'});
 assert.equal(other.verify(cert).valid,false);
});
test('expired certificates and current-evidence revocation cannot authorize retention',async()=>{
 const f=setup(),cert=await f.engine.issue(input);
 f.setCurrent(false);
 assert.equal(await f.engine.isCurrent(cert),false);
 const expired=createBackupRecoveryCertificate({evidence:{read:async()=>proof,isVerified:async()=>true},
  signingKey:Buffer.alloc(32,9),keyId:'synthetic-key-v1',ttlSeconds:60,now:()=>f.time+3601*1000});
 assert.equal(expired.verify(cert).valid,false);
});
test('rejects weak signing keys and malformed certificate payloads',()=>{
 assert.throws(()=>createBackupRecoveryCertificate({evidence:{},signingKey:Buffer.alloc(8),keyId:'k'}));
 const f=setup();
 assert.equal(f.engine.verify({payload:{},signature:'x'.repeat(64)}).valid,false);
});
