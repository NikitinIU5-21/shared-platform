import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import {randomUUID,createHmac} from 'node:crypto';
import {createPostgresHmacDependencyInventory} from '../packages/security-core/postgres-hmac-dependency-inventory.js';
test('HMAC diagnostic distinguishes registered active, historic and transition keys',async()=>{
  if(!process.env.TEST_PG_URL)throw Error('TEST_PG_URL required');
  const pool=new pg.Pool({connectionString:process.env.TEST_PG_URL}),app=randomUUID();
  const old=Buffer.alloc(32,7),next=Buffer.alloc(32,8);
  const c={applicationId:app,environment:'test',purpose:'hmac',fenceId:'test',keyId:'old'};
  const tag=(k,marker,...extra)=>createHmac('sha256',k).update([marker,app,...extra].join('\0')).digest('hex');
  let allow=true;
  const inspect=createPostgresHmacDependencyInventory({pool,authorize:s=>s.applicationId===app,canMaintain:()=>allow,resolveCandidate:s=>s.keyId==='old'?old:next});
  const tables=['shared_auth_contact_lookup_campaigns','shared_bot_lookup_rotations','shared_notification_owner_rotations','shared_notification_idempotency_keys','shared_notification_rate_keys'];
  try{
    assert.equal((await inspect({...c,domain:'rate'})).status,'unregistered');
    await pool.query("INSERT INTO shared_auth_contact_lookup_campaigns(application_id,source_tag,target_tag,active_index,consolidation_state) VALUES($1,$2,$3,'target','done')",[app,tag(old,'contact-lookup-staging-v1'),tag(next,'contact-lookup-staging-v1')]);
    for(const channel of ['telegram','max'])await pool.query("INSERT INTO shared_bot_lookup_rotations(application_id,channel,bot_id,source_tag,target_tag,state,phase,total) VALUES($1,$2,'1',$3,$4,'done','complete',0)",[app,channel,tag(old,'bot-lookup-rotation-v1',channel,'1'),tag(next,'bot-lookup-rotation-v1',channel,'1')]);
    await pool.query("INSERT INTO shared_notification_owner_rotations(application_id,source_tag,target_tag,state) VALUES($1,$2,$3,'done')",[app,tag(old,'notification-owner-key-v1'),tag(next,'notification-owner-key-v1')]);
    await pool.query("INSERT INTO shared_notification_idempotency_keys(application_id,active_tag,previous_tag) VALUES($1,$2,$3)",[app,tag(next,'notification-idempotency-key-v1'),tag(old,'notification-idempotency-key-v1')]);
    await pool.query("INSERT INTO shared_notification_rate_keys(application_id,active_tag) VALUES($1,$2)",[app,tag(next,'notification-rate-key-v1')]);
    for(const domain of ['contact','telegram','max','owner','idempotency','rate']){
      const scope={...c,domain,...(['telegram','max'].includes(domain)?{botId:'1'}:{})};
      const a=await inspect(scope),b=await inspect({...scope,keyId:'new'});
      assert.equal(a.status,domain==='idempotency'?'dependent':domain==='rate'?'not_recorded':'historical');
      assert.equal(b.status,'active');assert.equal(a.retirementAuthorized,false);
    }
    await pool.query("UPDATE shared_auth_contact_lookup_campaigns SET consolidation_state='running' WHERE application_id=$1",[app]);
    assert.equal((await inspect({...c,domain:'contact'})).status,'dependent');
    assert.equal((await inspect({...c,domain:'telegram',botId:'2'})).status,'unregistered');
    await assert.rejects(inspect({...c,applicationId:'foreign',domain:'rate'}),/denied/);
    allow=false;await assert.rejects(inspect({...c,domain:'rate'}),/denied/);
  }finally{try{for(const t of tables)await pool.query('DELETE FROM '+t+' WHERE application_id=$1',[app]);}finally{await pool.end();}}
});
