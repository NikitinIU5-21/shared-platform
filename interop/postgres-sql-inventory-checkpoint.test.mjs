import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import pg from 'pg';
import {createSqlInventoryCampaign,initialSqlInventoryProgress} from '../packages/security-core/sql-inventory-campaign.js';
import {createPostgresSqlInventoryCheckpoint} from '../packages/security-core/postgres-sql-inventory-checkpoint.js';
import {createPostgresPagedSqlInventory} from '../packages/security-core/postgres-paged-sql-inventory.js';
import {createKeyProvider} from '../packages/security-core/key-provider.js';
import {encryptBytes} from '../packages/security-core/index.js';
test('SQL inventory resumes real pages and commits counts exactly once',async()=>{
  if(!process.env.TEST_PG_URL)throw Error('TEST_PG_URL required');
  const pool=new pg.Pool({connectionString:process.env.TEST_PG_URL});
  const c={applicationId:'sql-inv-'+randomBytes(8).toString('hex'),campaignId:randomBytes(32).toString('hex'),keyId:'old',fenceId:'test-fence',limit:1};
  const key=Buffer.alloc(32,7);
  try{
    await pool.query((await readFile(new URL('../database/postgresql/028_sql_inventory_checkpoints.sql',import.meta.url),'utf8')).replace('CREATE TABLE','CREATE TABLE IF NOT EXISTS'));
    for(const subject of ['a','b']){
      await pool.query('INSERT INTO shared_auth_accounts(application_id,subject_id,created_at,updated_at) VALUES($1,$2,0,0)',[c.applicationId,subject]);
      const env=encryptBytes(Buffer.from('{}'),{key,keyId:'old',context:{applicationId:c.applicationId,ownerId:subject==='a'?'a':'wrong',objectId:'profile'}});
      await pool.query('INSERT INTO shared_auth_profiles(application_id,subject_id,schema_version,profile_envelope,updated_at) VALUES($1,$2,1,$3,0)',[c.applicationId,subject,env]);
    }
    const store=createPostgresSqlInventoryCheckpoint(pool);
    let allowed=true;
    const authorize=s=>s.applicationId===c.applicationId,canMaintain=()=>allowed;
    const page=createPostgresPagedSqlInventory({pool,keyProvider:createKeyProvider({activeKeyId:'old',resolveKey:()=>key}),authorize,canMaintain});
    const config={store,page,authorize,canMaintain},step=()=>createSqlInventoryCampaign(config)(c);
    const first=await step();assert.equal(first.counts[0].matches,1);assert.equal(first.source,'profiles');
    const stale=await store.read(c);assert.deepEqual(stale.progress.after,['a']);
    const second=await step();assert.equal(second.counts[0].total,2);assert.equal(second.counts[0].unknown,1);
    assert.equal(await store.advance(c,stale.revision,initialSqlInventoryProgress()),false);
    let final;for(let i=0;i<10;i++)final=await step();
    assert.equal(final.phase,'complete');assert.equal(final.complete,false);assert.equal(final.retirementAuthorized,false);assert.equal(final.counts[0].total,2);
    assert.equal((await step()).advanced,false);
    await assert.rejects(createSqlInventoryCampaign(config)({...c,keyId:'different'}),/scope mismatch/);
    await assert.rejects(createSqlInventoryCampaign(config)({...c,fenceId:'different'}),/scope mismatch/);
    allowed=false;await assert.rejects(step(),/denied/);
  }finally{try{await pool.query('DELETE FROM shared_sql_inventory_checkpoints WHERE application_id=$1',[c.applicationId]);await pool.query('DELETE FROM shared_auth_accounts WHERE application_id=$1',[c.applicationId]);}finally{await pool.end();}}
});
