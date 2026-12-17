import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import pg from 'pg';
import {createKeyLifecycle} from '../packages/security-core/key-lifecycle.js';
import {createPostgresKeyLifecycleStore} from '../packages/security-core/postgres-key-lifecycle.js';
test('key lifecycle registry persists transitions and rejects stale revisions',async()=>{
  if(!process.env.TEST_PG_URL)throw Error('TEST_PG_URL required');
  const pool=new pg.Pool({connectionString:process.env.TEST_PG_URL});
  const c={applicationId:'keys-'+randomBytes(8).toString('hex'),environment:'test',purpose:'media',fenceId:'fence-1'};
  try{
    await pool.query((await readFile(new URL('../database/postgresql/027_key_lifecycle_registry.sql',import.meta.url),'utf8')).replace('CREATE TABLE','CREATE TABLE IF NOT EXISTS'));
    const store=createPostgresKeyLifecycleStore(pool);let ready=false,allowed=true;
    const run=createKeyLifecycle({store,authorize:()=>true,canMaintain:()=>allowed,assess:()=>({ready,blockers:ready?[]:['references']})});
    const step=(action,keyId)=>run({...c,action,keyId});
    await step('stage','old');await step('activate','old');await step('stage','new');
    const stale=await store.read(c);
    const active=await step('activate','new');
    assert.deepEqual(active.registry,[{keyId:'old',state:'decrypt_only'},{keyId:'new',state:'active'}]);
    assert.equal(await store.advance(c,stale.revision,stale.registry),false);
    assert.equal((await step('request_retirement','old')).status,'blocked');
    ready=true;const pending=await step('request_retirement','old');
    assert.equal(pending.registry[0].state,'retirement_pending');assert.equal(pending.retirementAuthorized,false);
    await assert.rejects(step('request_retirement','new'),/Invalid lifecycle/);
    await assert.rejects(step('stage','old'),/already registered/);
    assert.equal((await step('cancel_retirement','old')).registry[0].state,'decrypt_only');
    allowed=false;await assert.rejects(step('stage','another'),/denied/);
    assert.equal((await store.read(c)).registry.length,2);
  }finally{try{await pool.query('DELETE FROM shared_key_lifecycle_registry WHERE application_id=$1',[c.applicationId]);}finally{await pool.end();}}
});
