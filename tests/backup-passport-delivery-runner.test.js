import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createPassportDeliveryRunner} from '../packages/backup-core/passport-delivery-runner.js';
const c={applicationId:'app',environment:'test',backupId:'a'.repeat(64),leaseToken:'b'.repeat(64),target:'one'},bytes=Buffer.alloc(64,7),digest=createHash('sha256').update(bytes).digest('hex');
test('passport runner independently fences publication and checkpoints only verified exact ciphertext',async()=>{
  let lease=true,guard=true,proof=true,settled=[],published=0;
  const jobs={claim:()=>({...c,digest,bytes}),active:()=>lease,settle(v){settled.push(v);return v.result?'completed':'pending';}};
  const distributor={publish(v){published++;assert.deepEqual(v.targets,['one']);assert.deepEqual(v.bytes,bytes);return {digest:proof?digest:'f'.repeat(64),size:bytes.length,allVerified:true,results:[{target:'one',status:'verified'}],verifiedTargets:['one']};}};
  const run=createPassportDeliveryRunner({jobs,distributor,authorize:()=>true,withRecoveryGuard:async(c,fn)=>fn(async()=>{if(!guard)throw Error('retired');})});
  assert.equal((await run(c)).status,'completed');assert.equal(settled[0].result.digest,digest);
  proof=false;assert.equal((await run(c)).status,'retry');assert.equal(settled[1].result,null);
  guard=false;assert.equal((await run(c)).status,'retry');assert.equal(published,2);
  lease=false;assert.equal((await run(c)).status,'lease-lost');assert.equal(settled.length,3);
});
