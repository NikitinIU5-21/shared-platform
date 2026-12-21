import test from 'node:test';
import assert from 'node:assert/strict';
import {createQuotaRepair} from '../packages/media-core/quota-repair.js';
import {createLocalMediaMaintenanceBarrier} from '../packages/media-core/maintenance-barrier.js';
import {createMediaQuotaService,createInMemoryMediaQuotaStore} from '../packages/media-core/quotas.js';
test('explicit repair retains interrupted reservation and retries idempotently',async()=>{
 const applicationId='app',ownerId='owner',objectId='object',request={ownerId,objectId,actor:'admin',approved:true};
 const quotaService=createMediaQuotaService({applicationId,store:createInMemoryMediaQuotaStore()});
 const events=[];const audit=e=>{events.push(e.phase);return true;};
 let held=false,allowed=true,interrupt=true;
 const repair=createQuotaRepair({applicationId,audit,quotaService,barrier:createLocalMediaMaintenanceBarrier(),authorize:()=>allowed,hasHold:()=>held,verifyObject:r=>({applicationId,ownerId:r.ownerId,objectId:r.objectId,sizeBytes:40,authenticated:true,repairAuthorized:false})});
 await assert.rejects(repair({...request,approved:false}),/approval/);
 held=true;await assert.rejects(repair(request),/protected/);held=false;
 const failing=createQuotaRepair({applicationId,audit,quotaService:{...quotaService,commit:async r=>{if(interrupt)throw Error('interrupted');return quotaService.commit(r);}},barrier:createLocalMediaMaintenanceBarrier(),authorize:()=>true,hasHold:()=>false,verifyObject:r=>({applicationId,ownerId:r.ownerId,objectId:r.objectId,sizeBytes:40,authenticated:true,repairAuthorized:false})});
 await assert.rejects(failing(request),/interrupted/);
 assert.equal((await quotaService.findEntry(request)).state,'reserved');
 interrupt=false;assert.equal((await repair(request)).changed,true);
 assert.equal((await repair(request)).changed,false);
 allowed=false;await assert.rejects(repair(request),/denied/);
 assert.equal((await quotaService.usage({ownerId})).bytes,40);
 assert.deepEqual(events,['started','outcome_unknown','started','committed']);
});

test('unavailable audit blocks mutation',async()=>{
 const applicationId='app',quotaService=createMediaQuotaService({applicationId,store:createInMemoryMediaQuotaStore()});
 const repair=createQuotaRepair({applicationId,quotaService,barrier:createLocalMediaMaintenanceBarrier(),authorize:()=>true,hasHold:()=>false,audit:()=>false,verifyObject:r=>({applicationId,ownerId:r.ownerId,objectId:r.objectId,sizeBytes:40,authenticated:true,repairAuthorized:false})});
 await assert.rejects(repair({ownerId:'owner',objectId:'object',approved:true}),/audit unavailable/);
 assert.equal((await quotaService.usage({ownerId:'owner'})).objects,0);
});
