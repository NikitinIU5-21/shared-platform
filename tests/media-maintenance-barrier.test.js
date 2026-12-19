import test from 'node:test';
import assert from 'node:assert/strict';
import {createLocalMediaMaintenanceBarrier} from '../packages/media-core/maintenance-barrier.js';
test('maintenance excludes mutations and other maintenance in same application',async()=>{
 const b=createLocalMediaMaintenanceBarrier();
 let lease;
 await b.withMaintenance('app',async l=>{
  lease=l;assert.equal(l.assertHeld(),true);
  await assert.rejects(b.withMutation('app',()=>assert.fail()),{code:'MEDIA_MAINTENANCE_BUSY'});
  await assert.rejects(b.withMaintenance('app',()=>assert.fail()),{code:'MEDIA_MAINTENANCE_BUSY'});
  assert.equal(await b.withMutation('other',()=>42),42);
 });
 assert.throws(()=>lease.assertHeld(),/lost/);
 assert.equal(await b.withMutation('app',()=>42),42);
});
test('in-flight mutations block maintenance and exceptions release the barrier',async()=>{
 const b=createLocalMediaMaintenanceBarrier();
 await assert.rejects(b.withMutation('app',async()=>{
  await b.withMutation('app',async()=>{await assert.rejects(b.withMaintenance('app',()=>assert.fail()),{code:'MEDIA_MAINTENANCE_BUSY'});});
  throw new Error('synthetic failure');
 }),/synthetic failure/);
 assert.equal(await b.withMaintenance('app',()=>true),true);
});
