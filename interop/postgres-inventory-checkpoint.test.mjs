import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import pg from 'pg';
import {createInventoryCampaign,initialInventoryProgress} from '../packages/media-core/inventory-campaign.js';
import {createPostgresInventoryCheckpoint} from '../packages/media-core/postgres-inventory-checkpoint.js';
test('durable inventory cursor survives restart and CAS rejects duplicate commits',async()=>{
  if(!process.env.TEST_PG_URL)throw Error('TEST_PG_URL required');
  const pool=new pg.Pool({connectionString:process.env.TEST_PG_URL});
  const c={applicationId:'inventory-'+randomBytes(8).toString('hex'),campaignId:randomBytes(32).toString('hex'),keyId:'old',fenceId:'fence-1',limit:1};
  const cursor='7f4e3b2a-1c9d-4f6e-8a7b-1234567890ab';
  const pageCounts={metadata:1,matched:1,missing:0,verified:1,pending:0,failed:0,usesKey:1};
  try{
    await pool.query((await readFile(new URL('../database/postgresql/026_media_inventory_checkpoints.sql',import.meta.url),'utf8')).replace('CREATE TABLE','CREATE TABLE IF NOT EXISTS'));
    const store=createPostgresInventoryCheckpoint(pool);
    let allowed=true;
    const config={store,authorize:()=>true,canMaintain:()=>allowed,inventory:{
      metadataPage:async({after})=>({counts:pageCounts,done:after!==null,nextAfter:after===null?cursor:null}),
      filesystemSummary:async()=>({counts:{files:3,temporary:0,unexpected:0}})
    }};
    const first=await createInventoryCampaign(config)(c);assert.equal(first.counts.metadata,1);
    const stale=await store.read(c);
    assert.equal(stale.progress.after,cursor);
    const second=await createInventoryCampaign(config)(c);assert.equal(second.phase,'filesystem');assert.equal(second.counts.metadata,2);
    assert.equal(await store.advance(c,stale.revision,initialInventoryProgress()),false);
    const final=await createInventoryCampaign(config)(c);assert.equal(final.orphan,1);assert.equal(final.clean,false);assert.equal(final.retirementAuthorized,false);
    assert.equal((await createInventoryCampaign(config)(c)).advanced,false);
    await assert.rejects(createInventoryCampaign(config)({...c,fenceId:'new-fence'}),/scope mismatch/);
    allowed=false;await assert.rejects(createInventoryCampaign(config)(c),/denied/);
  }finally{try{await pool.query('DELETE FROM shared_media_inventory_checkpoints WHERE application_id=$1 AND campaign_id=$2',[c.applicationId,c.campaignId]);}finally{await pool.end();}}
});
