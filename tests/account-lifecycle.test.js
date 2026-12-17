import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createAccountLifecycle} from '@nikitiniu5-21/auth-core/lifecycle';
test('lifecycle scope, authorization, strict cleanup gate and request matching',async()=>{
  let request=null,erased=0,ready=false;
  const store={
    exportMetadata:async c=>c,
    freeze:async c=>request??=( {requestId:c.requestId,accountStatus:'disabled'} ),
    getRequest:async()=>request,
    erase:async c=>{erased++;return c.requestId===request.requestId;}
  };
  const service=createAccountLifecycle({applicationId:'app',store,authorize:c=>c.context==='trusted'&&c.subjectId==='owner',canErase:()=>ready});
  const input={subjectId:'owner',context:'trusted'};
  await assert.rejects(service.beginDeletion({...input,subjectId:'other'}),/forbidden/);
  assert.deepEqual(await service.exportMetadata(input),{applicationId:'app',subjectId:'owner'});
  const r=await service.beginDeletion(input);assert.match(r.requestId,/^[a-f0-9]{64}$/);
  assert.equal((await service.beginDeletion(input)).requestId,r.requestId);
  assert.equal((await service.finalizeDeletion({...input,requestId:r.requestId})).reason,'cleanup_or_retention_pending');
  ready='true';assert.equal((await service.finalizeDeletion({...input,requestId:r.requestId})).erased,false);
  ready=true;assert.equal((await service.finalizeDeletion({...input,requestId:'0'.repeat(64)})).erased,false);
  assert.equal(erased,0);
  assert.equal((await service.finalizeDeletion({...input,requestId:r.requestId})).erased,true);
  assert.equal(erased,1);
});
