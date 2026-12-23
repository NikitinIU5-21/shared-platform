import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createMemoryMaintenanceBarrier} from '../packages/maintenance-barrier/memory.js';
test('maintenance leases isolate scopes and exclude conflicting writers',async()=>{
 const barrier=createMemoryMaintenanceBarrier({authorize:()=>true});
 const scope={applicationId:'fixture',workspaceId:'studio'};
 await barrier.withShared(scope,async()=>{
  await barrier.withShared(scope,async()=>{});
  await assert.rejects(barrier.acquireExclusive(scope),/busy/);
 });
 const lease=await barrier.acquireExclusive(scope);
 try{
  assert.equal(await lease.assertHeld(),true);
  await assert.rejects(barrier.withShared(scope,async()=>assert.fail('write executed')),/busy/);
  await assert.rejects(barrier.acquireExclusive(scope),/busy/);
  await barrier.withShared({...scope,workspaceId:'other'},async()=>{});
  await barrier.withShared({...scope,applicationId:'other'},async()=>{});
 }finally{await lease.release();}
 await lease.release();
 await assert.rejects(lease.assertHeld(),/closed/);
 await assert.rejects(barrier.withShared(scope,async()=>{throw Error('fixture failure');}),/fixture failure/);
 const next=await barrier.acquireExclusive(scope);await next.release();
});
test('maintenance authorization fails closed',async()=>{
 const barrier=createMemoryMaintenanceBarrier({authorize:()=>false});
 const scope={applicationId:'fixture',workspaceId:'studio'};
 await assert.rejects(barrier.acquireExclusive(scope),/denied/);
 await assert.rejects(barrier.withShared(scope,async()=>assert.fail('write executed')),/denied/);
});
