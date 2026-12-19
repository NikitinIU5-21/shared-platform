import test from 'node:test';
import assert from 'node:assert/strict';
import {createQuotaRecoveryPlan} from '../packages/media-core/quota-recovery-plan.js';
import {createLocalMediaMaintenanceBarrier} from '../packages/media-core/maintenance-barrier.js';
const page=entries=>({entries,done:true,nextAfter:null,repairPerformed:false});
test('dry run lists protected and manual-review candidates under barrier',async()=>{
 const barrier=createLocalMediaMaintenanceBarrier();
 const plan=createQuotaRecoveryPlan({applicationId:'app',barrier,authorize:()=>true,hasHold:({objectId})=>objectId==='held',
 audit:async()=>{await assert.rejects(barrier.withMutation('app',()=>assert.fail()),{code:'MEDIA_MAINTENANCE_BUSY'});return page([{objectId:'held',category:'orphan_object'},{objectId:'ok',category:'consistent'}]);},
 reverseAudit:()=>page([{objectId:'missing',category:'metadata_without_quota'}])});
 const r=await plan({ownerId:'owner',actor:'admin'});
 assert.deepEqual(r.candidates.map(x=>x.disposition),['protected','manual_review']);
 assert.equal(r.dryRun,true);assert.equal(r.repairAuthorized,false);assert.equal(r.repairPerformed,false);
});
test('denial and unknown hold status fail closed',async()=>{
 const config={applicationId:'app',barrier:createLocalMediaMaintenanceBarrier(),audit:()=>page([{objectId:'x',category:'orphan_object'}]),reverseAudit:()=>page([]),hasHold:()=>undefined};
 await assert.rejects(createQuotaRecoveryPlan({...config,authorize:()=>false})({ownerId:'owner'}),/denied/);
 await assert.rejects(createQuotaRecoveryPlan({...config,authorize:()=>true})({ownerId:'owner'}),/Hold status/);
});

test('estimates only known non-destructive accounting changes',async()=>{
 const plan=createQuotaRecoveryPlan({applicationId:'app',barrier:createLocalMediaMaintenanceBarrier(),authorize:()=>true,hasHold:({objectId})=>objectId==='held',
 audit:()=>page([{objectId:'pending',category:'reservation_commit_pending',sizeBytes:12,metadataSizeBytes:12},{objectId:'orphan',category:'orphan_quota_entry',sizeBytes:100}]),
 reverseAudit:()=>page([{objectId:'new',category:'metadata_without_quota',metadataSizeBytes:40},{objectId:'held',category:'metadata_without_quota',metadataSizeBytes:90}])});
 const r=await plan({ownerId:'owner'});
 assert.deepEqual(r.estimate,{potentialObjects:1,potentialBytes:40,unestimated:1,complete:false});
 assert.equal(r.candidates[1].delta,null);assert.equal(r.candidates[3].delta,null);
});

test('planner authenticates only estimable unheld candidates under maintenance',async()=>{
 const barrier=createLocalMediaMaintenanceBarrier(),calls=[];
 const config={applicationId:'app',barrier,authorize:()=>true,hasHold:({objectId})=>objectId==='held',audit:()=>page([]),reverseAudit:()=>page([{objectId:'new',category:'metadata_without_quota',metadataSizeBytes:40},{objectId:'held',category:'metadata_without_quota',metadataSizeBytes:90}])};
 const verifyObject=async r=>{calls.push(r.objectId);await assert.rejects(barrier.withMutation('app',()=>assert.fail()),{code:'MEDIA_MAINTENANCE_BUSY'});return {applicationId:'app',ownerId:r.ownerId,objectId:r.objectId,sizeBytes:40,authenticated:true,repairAuthorized:false};};
 const r=await createQuotaRecoveryPlan({...config,verifyObject})({ownerId:'owner'});
 assert.deepEqual(calls,['new']);assert.deepEqual(r.candidates.map(c=>c.authenticated),[true,false]);assert.equal(r.repairAuthorized,false);
 await assert.rejects(createQuotaRecoveryPlan({...config,verifyObject:()=>({authenticated:true})})({ownerId:'owner'}),/Invalid object verification/);
 await assert.rejects(createQuotaRecoveryPlan({...config,verifyObject:()=>{throw Error('Authentication failed');}})({ownerId:'owner'}),/Authentication failed/);
});
