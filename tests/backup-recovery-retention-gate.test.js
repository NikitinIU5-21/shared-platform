import test from 'node:test';
import assert from 'node:assert/strict';
import {createBackupRecoveryRetentionGate} from '../packages/backup-core/recovery-retention-gate.js';
const scope={applicationId:'synthetic-app',environment:'test',backupId:'a'.repeat(64),manifestId:'b'.repeat(64),actor:'synthetic-operator'};
const release={releaseId:'release-2026.12.19',releaseDigest:'c'.repeat(64)};
function setup({authorized=true,current=true,eligible=true,certificate=true,throwLoad=false}={}){
 const calls=[];
 const gate=createBackupRecoveryRetentionGate({
  certificates:{async isCurrent(cert,expected){calls.push(['verify',cert,expected]);return current;}},
  loadCertificate:async s=>{calls.push(['load',s]);if(throwLoad)throw Error('synthetic store unavailable');return certificate?{payload:{},signature:'synthetic'}:null;},
  resolveRelease:async s=>{calls.push(['release',s]);return release;},
  authorize:async s=>{calls.push(['authorize',s.action]);return authorized;},
  canExpire:async s=>{calls.push(['eligible',s]);return eligible;}
 });
 return {gate,calls};
}
test('retention restore proof requires a signed certificate current for exact scope and release',async()=>{
 const f=setup();
 assert.equal(await f.gate.restoreVerified(scope),true);
 const verify=f.calls.find(x=>x[0]==='verify');
 assert.equal(verify[2].backupId,scope.backupId);
 assert.equal(verify[2].manifestId,scope.manifestId);
 assert.equal(verify[2].releaseDigest,release.releaseDigest);
});
test('missing, stale, unauthorized and unavailable certificate reads fail closed',async()=>{
 for(const options of [{certificate:false},{current:false},{authorized:false},{throwLoad:true}]){
  const f=setup(options);
  assert.equal(await f.gate.restoreVerified(scope),false);
 }
});
test('retention eligibility remains a separate required policy decision',async()=>{
 const f=setup({eligible:false});
 assert.equal(await f.gate.canExpire(scope),false);
 assert.equal(f.calls.some(x=>x[0]==='eligible'),true);
 const allowed=setup();
 assert.equal(await allowed.gate.canExpire(scope),true);
});
test('malformed backup scope never reaches certificate or eligibility stores',async()=>{
 const f=setup();
 assert.equal(await f.gate.restoreVerified({...scope,backupId:'bad'}),false);
 assert.equal(await f.gate.canExpire({...scope,manifestId:'bad'}),false);
 assert.equal(f.calls.length,0);
});
