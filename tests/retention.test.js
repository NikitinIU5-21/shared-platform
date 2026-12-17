import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRetentionRunner} from '@nikitiniu5-21/auth-core/retention';
test('retention explicitly configured, authorized and held by category',async()=>{
  let allow=false,calls=0;
  const store={prune:async c=>{calls++;assert.deepEqual(c,{applicationId:'app',kind:'sessions',days:0,limit:10});return 1;}};
  const svc=createRetentionRunner({applicationId:'app',store,retentionDays:{sessions:0},authorize:c=>c.context==='worker',canPrune:()=>allow});
  await assert.rejects(svc.runBatch({kind:'sessions',context:'guest'}),/forbidden/);
  assert.equal((await svc.runBatch({kind:'sessions',context:'worker'})).status,'held');
  assert.equal((await svc.runBatch({kind:'invitations',context:'worker'})).status,'not_configured');
  assert.equal(calls,0);allow=true;
  assert.equal((await svc.runBatch({kind:'sessions',context:'worker',limit:10})).removed,1);
  assert.throws(()=>createRetentionRunner({applicationId:'app',store,retentionDays:{notification_history:0},authorize:()=>true,canPrune:()=>true}));
});
