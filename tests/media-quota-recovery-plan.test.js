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
