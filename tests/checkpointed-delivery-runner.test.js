import test from 'node:test';
import assert from 'node:assert/strict';
import {createBackupDeliveryRunner} from '../packages/backup-core/delivery-runner.js';
const c={applicationId:'app',environment:'test',backupId:'a'.repeat(64),manifestId:'b'.repeat(64),leaseToken:'c'.repeat(64)};
test('delivery runner passes the active lease to the coordinator and uses short progress delay',async()=>{
  let outcome={status:'progress',manifestId:c.manifestId},settlements=[],seen;
  const jobs={claim:()=>c,active:v=>v.leaseToken===c.leaseToken,settle(v){settlements.push(v);return true;}};
  const catalog={read:()=>({state:'pinned',targets:['one'],pin:{reference:{objectId:c.manifestId},eligibleTargets:['one']}})};
  const run=createBackupDeliveryRunner({jobs,catalog,chunkWorker:async()=>({status:'idle'}),coordinator:async v=>{seen=v;return outcome;},authorize:()=>true});
  assert.equal((await run(c)).status,'progress');assert.equal(seen.leaseToken,c.leaseToken);
  assert.equal(settlements[0].retryDelaySeconds,1);assert.equal(settlements[0].completed,false);
  outcome={status:'progress',manifestId:'d'.repeat(64)};
  assert.equal((await run(c)).status,'retry');assert.equal(settlements[1].retryDelaySeconds,60);
  outcome={status:'recorded',result:{allVerified:true,reference:{objectId:c.manifestId}}};
  assert.equal((await run(c)).status,'completed');assert.equal(settlements[2].completed,true);
});
