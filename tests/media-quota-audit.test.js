import test from 'node:test';
import assert from 'node:assert/strict';
import {createMediaQuotaService,createInMemoryMediaQuotaStore} from '../packages/media-core/quotas.js';
import {createMediaQuotaAudit} from '../packages/media-core/quota-audit.js';
function fixture(){
 const quotaService=createMediaQuotaService({store:createInMemoryMediaQuotaStore(),applicationId:'app',maxObjects:10,maxBytes:1000});
 const metadata=new Map(),objects=new Map();
 const metadataStore={async find(app,id){return metadata.get(app+':'+id)??null;}};
 const objectStore={async get({applicationId,objectId}){return objects.get(applicationId+':'+objectId)??null;}};
 const audit=createMediaQuotaAudit({quotaService,metadataStore,objectStore,authorize:async()=>true,canMaintain:async()=>true});
 return {quotaService,metadata,objects,audit};
}
test('read-only quota audit classifies live, orphaned, missing and pending entries',async()=>{
 const f=fixture(),ids=['01-live','02-reserved','03-orphan-quota','04-missing-object','05-orphan-object'];
 for(const id of ids)await f.quotaService.reserve({ownerId:'owner',objectId:id,estimatedBytes:50});
 await f.quotaService.commit({ownerId:'owner',objectId:ids[0],actualBytes:40});
 f.metadata.set('app:'+ids[0],{applicationId:'app',objectId:ids[0],ownerId:'owner',status:'active',sizeBytes:40});
 f.metadata.set('app:'+ids[1],{applicationId:'app',objectId:ids[1],ownerId:'owner',status:'active',sizeBytes:50});
 f.metadata.set('app:'+ids[3],{applicationId:'app',objectId:ids[3],ownerId:'owner',status:'active',sizeBytes:50});
 f.objects.set('app:'+ids[0],{version:1});f.objects.set('app:'+ids[1],{version:1});f.objects.set('app:'+ids[4],{version:1});
 const report=await f.audit({ownerId:'owner',actor:'admin',limit:10});
 assert.equal(report.done,true);assert.equal(report.clean,false);
 assert.equal(report.counts.consistent,1);
 assert.equal(report.counts.reservation_commit_pending,1);
 assert.equal(report.counts.orphan_quota_entry,1);
 assert.equal(report.counts.missing_object,1);
 assert.equal(report.counts.orphan_object,1);
 assert.equal(report.repairPerformed,false);assert.equal(report.retirementAuthorized,false);
 assert.equal((await f.quotaService.usage({ownerId:'owner'})).objects,5);
});
test('quota audit paginates without skipping or duplicating entries',async()=>{
 const f=fixture();
 for(const id of ['a','b','c','d','e'])await f.quotaService.reserve({ownerId:'owner',objectId:id,estimatedBytes:10});
 const first=await f.audit({ownerId:'owner',limit:2});
 const second=await f.audit({ownerId:'owner',afterObjectId:first.nextAfter,limit:2});
 const third=await f.audit({ownerId:'owner',afterObjectId:second.nextAfter,limit:2});
 assert.deepEqual(first.entries.map(x=>x.objectId),['a','b']);assert.equal(first.done,false);
 assert.deepEqual(second.entries.map(x=>x.objectId),['c','d']);assert.equal(second.done,false);
 assert.deepEqual(third.entries.map(x=>x.objectId),['e']);assert.equal(third.done,true);
});
test('quota audit rechecks authorization and never mutates on denial',async()=>{
 const f=fixture();await f.quotaService.reserve({ownerId:'owner',objectId:'a',estimatedBytes:10});
 const denied=createMediaQuotaAudit({quotaService:f.quotaService,metadataStore:{async find(){return null;}},objectStore:{async get(){return null;}},authorize:async()=>false,canMaintain:async()=>true});
 await assert.rejects(denied({ownerId:'owner'}),/denied/);
 assert.equal((await f.quotaService.usage({ownerId:'owner'})).objects,1);
});

test('uncertain storage response is never classified as absence',async()=>{
 const f=fixture();await f.quotaService.reserve({ownerId:'owner',objectId:'a',estimatedBytes:10});
 for(const value of [undefined,false,{},[]]){
  const audit=createMediaQuotaAudit({quotaService:f.quotaService,metadataStore:{find:()=>null},objectStore:{get:()=>value},authorize:()=>true,canMaintain:()=>true});
  await assert.rejects(audit({ownerId:'owner'}),/Uncertain storage response/);
 }
 const audit=createMediaQuotaAudit({quotaService:f.quotaService,metadataStore:{find:()=>({applicationId:'app',ownerId:'owner',objectId:'other',status:'active',sizeBytes:10})},objectStore:{get:()=>({version:1})},authorize:()=>true,canMaintain:()=>true});
 assert.equal((await audit({ownerId:'owner'})).entries[0].category,'owner_mismatch');
});
