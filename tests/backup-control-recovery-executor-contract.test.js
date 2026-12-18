import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createBackupControlRecoveryExecutionContract,
  assertBackupControlRecoveryExecutionRequest
} from '../packages/backup-core/control-recovery-executor-contract.js';

const h=n=>String(n).repeat(64).slice(0,64);
const plan={
 status:'planned',executionSupported:false,requiresManualApproval:true,
 scope:{applicationId:'sportdiary',environment:'source'},
 source:{snapshotId:h(1),generation:2,digest:h(2),schemaVersion:40},
 restore:{
  catalog:[{backupId:h(3),manifestId:h(4)}],
  holds:[{backupId:h(3),holdId:h(5)}],
  audit:[{eventId:h(6)}],
  schedule:{enabled:false,nextRunAt:null}
 },
 quarantine:{deliveryJobs:[{}],passportJobs:[{}],retention:[{}]},
 safety:{scheduleEnabled:false,deliveryEnabled:false,retentionEnabled:false,freshRecoveryDrillRequired:true,immutableAuditPreserved:true,activeHoldsPreserved:true}
};
const approval={approvalId:h(7),operatorRef:h(8),planDigest:'',sourceDigest:h(2),targetEnvironment:'recovery-staging',approvedAt:1000,expiresAt:5000};
const target={applicationId:'sportdiary',environment:'recovery-staging',databaseRef:'db:staging-01',isolation:'isolated'};
function contract(patch={}){
 return createBackupControlRecoveryExecutionContract({
  authorize:async()=>true,verifyApproval:async()=>true,...patch
 });
}
test('prepares an approval-bound manifest for an isolated target without executing writes',async()=>{
 const service=contract();
 const provisional=await service.prepare.bind(service);
 // The digest is intentionally derived by preparing only after a trusted signer supplies it.
 const requestPlan={...plan};
 const crypto=await import('node:crypto');
 const canonical=value=>Array.isArray(value)?'['+value.map(canonical).join(',')+']':value&&typeof value==='object'?
  '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}':JSON.stringify(value);
 const planDigest=crypto.createHash('sha256').update(canonical(requestPlan)).digest('hex');
 const request=await provisional({plan:requestPlan,approval:{...approval,planDigest},actor:'operator',target,now:2000});
 assert.equal(request.status,'prepared');
 assert.equal(request.executionSupported,false);
 assert.equal(request.requiresSeparateExecutorImplementation,true);
 assert.equal(request.operations.filter(x=>x.kind==='verify-manifest-and-key-reference').length,1);
 assert.equal(request.safety.workersMayStart,false);
 assert.equal(request.safety.productionPromotionAllowed,false);
 assert.equal(request.quarantine.deliveryJobs,1);
 assert.equal(assertBackupControlRecoveryExecutionRequest(request),true);
});
test('rejects approval bound to a different plan or source digest',async()=>{
 const service=contract();
 await assert.rejects(()=>service.prepare({plan,approval:{...approval,planDigest:h(9)},actor:'operator',target,now:2000}),/approval|digest/i);
});
test('rejects a production or same-environment target',async()=>{
 const service=contract();
 const crypto=await import('node:crypto');
 const canonical=value=>Array.isArray(value)?'['+value.map(canonical).join(',')+']':value&&typeof value==='object'?
  '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}':JSON.stringify(value);
 const planDigest=crypto.createHash('sha256').update(canonical(plan)).digest('hex');
 const signed={...approval,planDigest};
 await assert.rejects(()=>service.prepare({plan,approval:signed,actor:'operator',target:{...target,environment:'source'},now:2000}),/isolated/i);
});
test('requires a valid signature and explicit recovery authorization',async()=>{
 const crypto=await import('node:crypto');
 const canonical=value=>Array.isArray(value)?'['+value.map(canonical).join(',')+']':value&&typeof value==='object'?
  '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}':JSON.stringify(value);
 const planDigest=crypto.createHash('sha256').update(canonical(plan)).digest('hex');
 const signed={...approval,planDigest};
 await assert.rejects(()=>contract({authorize:async()=>false}).prepare({plan,approval:signed,actor:'operator',target,now:2000}),/authorization/i);
 await assert.rejects(()=>contract({verifyApproval:async()=>false}).prepare({plan,approval:signed,actor:'operator',target,now:2000}),/signature/i);
});
test('fails closed if the execution envelope is weakened',()=>{
 const unsafe={contractVersion:1,status:'prepared',executionSupported:false,requiresSeparateExecutorImplementation:true,
 source:{applicationId:'sportdiary',environment:'source',snapshotId:h(1),digest:h(2)},
 target:{applicationId:'sportdiary',environment:'staging',databaseRef:'db:staging',isolation:'isolated'},
 planDigest:h(3),operations:[{kind:'resume-delivery'}],
 safety:{writesOnlyToIsolatedTarget:true,sourceDatabaseReadOnly:true,scheduleEnabled:false,deliveryEnabled:false,retentionEnabled:false,
 destructiveOperationsAllowed:false,workersMayStart:false,freshRecoveryDrillRequired:true,productionPromotionAllowed:false}};
 assert.throws(()=>assertBackupControlRecoveryExecutionRequest(unsafe),/Invalid/);
});

test('rejects production targets and detects post-approval manifest mutation',async()=>{
 const crypto=await import('node:crypto');
 const canonical=value=>Array.isArray(value)?'['+value.map(canonical).join(',')+']':value&&typeof value==='object'?
  '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}':JSON.stringify(value);
 const planDigest=crypto.createHash('sha256').update(canonical(plan)).digest('hex');
 const signed={...approval,planDigest};
 const service=contract();
 await assert.rejects(()=>service.prepare({plan,approval:signed,actor:'operator',target:{...target,environment:'production'},now:2000}),/Production recovery targets/);
 const request=await service.prepare({plan,approval:signed,actor:'operator',target,now:2000});
 const tampered={...request,operations:[...request.operations,{kind:'resume-delivery'}]};
 assert.throws(()=>assertBackupControlRecoveryExecutionRequest(tampered),/modified after approval/);
});
