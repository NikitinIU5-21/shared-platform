import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import {createPostgresPagedSqlInventory,SQL_INVENTORY_SOURCES} from '../packages/security-core/postgres-paged-sql-inventory.js';
import {randomUUID} from 'node:crypto';
import {encryptBytes} from '../packages/security-core/index.js';
import {createKeyProvider} from '../packages/security-core/key-provider.js';
import {createPostgresAuthenticatedServiceInventory} from '../packages/security-core/postgres-authenticated-service-inventory.js';
test('all eight service sources authenticate their original context',async()=>{
  if(!process.env.TEST_PG_URL)throw Error('TEST_PG_URL required');
  const pool=new pg.Pool({connectionString:process.env.TEST_PG_URL});
  const app=randomUUID(),other=randomUUID(),owner='owner',id='a'.repeat(64),key=Buffer.alloc(32,7),next=Buffer.alloc(32,8);
  const seal=(ownerId,objectId,keyId='old')=>encryptBytes(Buffer.from('fixture'),{key:keyId==='old'?key:next,keyId,context:{applicationId:app,ownerId,objectId}});
  let maintain=true;
  const inspect=createPostgresAuthenticatedServiceInventory({pool,keyProvider:createKeyProvider({activeKeyId:'new',resolveKey:k=>k==='old'?key:k==='new'?next:null}),authorize:s=>s.applicationId===app,canMaintain:()=>maintain});
  try{
    await pool.query("INSERT INTO shared_auth_accounts(application_id,subject_id,created_at,updated_at) VALUES($1,$2,0,0)",[app,owner]);
    const queue="INSERT INTO shared_notification_jobs(application_id,job_id,idempotency_digest,channel,kind,rate_key,min_interval_ms,payload_envelope,status,max_attempts,available_at_ms,created_at_ms,updated_at_ms) VALUES($1,$2,$2,'email','system',$2,0,$3,'failed',1,0,0,0)";
    await pool.query(queue,[app,id,seal('notification-queue',id)]);
    await pool.query(queue,[other,id,seal('notification-queue',id)]);
    for(const [kind,digest,field] of [['telegram','chat_digest','chat_envelope'],['max','user_digest','user_envelope']]){
      await pool.query("INSERT INTO shared_"+kind+"_bindings(application_id,bot_id,subject_id,attempt_id,"+digest+","+field+",linked_at) VALUES($1,'1',$2,$3,$3,$4,0)",[app,owner,id,seal(owner,kind+':1:'+id)]);
      await pool.query("INSERT INTO shared_"+kind+"_attempts(application_id,bot_id,subject_id,attempt_id,session_digest,issued_at,expires_at,window_started_at,issue_count,attempts_left,"+digest+","+field+",code_digest) VALUES($1,'1',$2,$3,$3,0,600,0,1,1,$3,$4,$3)",[app,owner,id,seal(owner,kind+':1:'+id)]);
    }
    await pool.query("INSERT INTO shared_export_archives(application_id,subject_id,archive_id,envelope,size_bytes,created_at,expires_at) VALUES($1,$2,$3,$4,1024,0,60)",[app,owner,id,seal(owner,'export:'+id)]);
    await pool.query("INSERT INTO shared_stream_exports(application_id,subject_id,archive_id,state,chunk_count,size_bytes,seal,created_at,expires_at) VALUES($1,$2,$3,'ready',1,1,$4,0,60)",[app,owner,id,seal(owner,'stream-export:'+id+':seal')]);
    await pool.query("INSERT INTO shared_stream_export_chunks(application_id,archive_id,chunk_index,size_bytes,envelope) VALUES($1,$2,0,1,$3)",[app,id,seal(owner,'stream-export:'+id+':chunk:0')]);
    const page=createPostgresPagedSqlInventory({pool,keyProvider:createKeyProvider({activeKeyId:'new',resolveKey:k=>k==='old'?key:k==='new'?next:null}),authorize:s=>s.applicationId===app,canMaintain:()=>maintain});
    for(const source of SQL_INVENTORY_SOURCES.slice(2)){
      const first=await page({applicationId:app,keyId:'old',source,limit:1});
      assert.equal(first.done,false);assert.equal(first.counts.matches,1);
      const last=await page({applicationId:app,keyId:'old',source,limit:1,after:first.nextAfter});
      assert.equal(last.done,true);assert.equal(last.counts.total,0);
    }
    const good=await inspect({applicationId:app,keyId:'old'});assert.equal(good.complete,true);assert.equal(good.counts.length,8);assert.ok(good.counts.every(c=>c.total===1&&c.verified===1&&c.matches===1&&c.unknown===0));assert.equal(good.retirementAuthorized,false);
    await pool.query("UPDATE shared_max_attempts SET user_envelope=$2 WHERE application_id=$1",[app,seal(owner,'wrong','new')]);
    const bad=await inspect({applicationId:app,keyId:'old'});assert.equal(bad.complete,false);assert.deepEqual(bad.counts.find(c=>c.source==='maxAttempts'),{source:'maxAttempts',total:1,verified:0,matches:0,unknown:1});
    await pool.query(queue,[app,'b'.repeat(64),seal('notification-queue','b'.repeat(64))]);
    const p1=await page({applicationId:app,keyId:'old',source:'notificationJobs',limit:1});
    const p2=await page({applicationId:app,keyId:'old',source:'notificationJobs',limit:1,after:p1.nextAfter});
    assert.equal(p2.counts.matches,1);assert.notDeepEqual(p1.nextAfter,p2.nextAfter);
    assert.deepEqual(await inspect({applicationId:app,keyId:'old',limit:1}),{coverage:'partial',complete:false,reason:'limit_exceeded',retirementAuthorized:false});
    await assert.rejects(inspect({applicationId:other,keyId:'old'}),/denied/);
    maintain=false;await assert.rejects(inspect({applicationId:app,keyId:'old'}),/denied/);
  }finally{try{await pool.query('DELETE FROM shared_notification_jobs WHERE application_id IN ($1,$2)',[app,other]);await pool.query('DELETE FROM shared_auth_accounts WHERE application_id=$1',[app]);}finally{await pool.end();}}
});
