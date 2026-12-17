import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createAccountCleanup} from '@nikitiniu5-21/auth-core/cleanup';
test('cleanup requires policy, exact scope and successful byte deletion',async()=>{
  let authorized=false,allowed=false,calls=0,finished=0,online=false;
  const objectId='10000000-0000-4000-8000-000000000001';
  const store={removeNotifications:async c=>{calls++;assert.equal(c.applicationId,'app');assert.match(c.ownerDigest,/^[a-f0-9]{64}$/);return 0;},markMediaBatch:async()=>[objectId],finishMedia:async()=>{finished++;return true;},remaining:async()=>({jobs:0,preferences:0,media:finished?0:1})};
  const svc=createAccountCleanup({applicationId:'app',lookupKey:Buffer.alloc(32,1),store,objectStore:{delete:async()=>online},authorize:()=>authorized,canClean:()=>allowed});
  const input={subjectId:'owner',requestId:'a'.repeat(64)};
  await assert.rejects(svc.runBatch(input),/forbidden/);authorized=true;
  assert.equal((await svc.runBatch(input)).reason,'policy_or_barrier_pending');assert.equal(calls,0);
  allowed=true;await assert.rejects(svc.runBatch({...input,applicationId:'other'}));
  await assert.rejects(svc.runBatch({...input,limit:101}));
  await assert.rejects(svc.runBatch(input),/pending/);assert.equal(finished,0);
  assert.equal(await svc.canErase(input),false);online=true;
  assert.equal((await svc.runBatch(input)).complete,true);assert.equal(await svc.canErase(input),true);
});
