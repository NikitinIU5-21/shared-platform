import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {createPostgresBackupMonitor} from '../packages/backup-core/postgres-monitor.js';
import {createNotificationQueue} from '../packages/notification-core/queue.js';
import {createPostgresNotificationQueueStore} from '../packages/notification-core/postgres-queue-store.js';

// Run after the notification and retention suites in the disposable integration database.
test('monitor persists transitions and recovers after notification commit without duplicate alerts',async()=>{
  assert.ok(process.env.TEST_PG_URL);
  const pool=new pg.Pool({connectionString:process.env.TEST_PG_URL});
  const app='health-'+randomUUID(), args=[app,'test'];
  const queue=createNotificationQueue({store:createPostgresNotificationQueueStore(pool),applicationId:app,
    activeKeyId:'k1',getEncryptionKey:()=>Buffer.alloc(32,3),lookupKey:Buffer.alloc(32,4),
    providerScopes:{email:'smtp-primary'},minIntervalMs:{email:0}});
  const options={pool,applicationId:app,environment:'test',authorize:v=>v.actor==='worker',queue,
    label:'Demo',channel:'email',destination:'operator@example.test'};
  const worker={actor:'worker'}, monitor=createPostgresBackupMonitor(options);
  const observe=()=>monitor.observe(worker);
  const dispatch=()=>monitor.dispatch(worker);
  const where=' WHERE application_id=$1 AND environment=$2';
  const sql=(q)=>pool.query(q,args);
  try {
    const migration=await readFile(new URL('../database/postgresql/035_backup_health.sql',import.meta.url),'utf8');
    await pool.query(migration.replaceAll('CREATE TABLE','CREATE TABLE IF NOT EXISTS').replace('CREATE INDEX','CREATE INDEX IF NOT EXISTS'));
    await assert.rejects(monitor.observe(),/denied/);
    await assert.rejects(monitor.dispatch(),/denied/);
    const results=await Promise.all([observe(),observe()]);
    assert.equal(results.filter(r=>r.changed).length,1);
    assert.deepEqual(results[0].issues,['missing']);
    const flaky=createPostgresBackupMonitor({...options,queue:{async enqueue(v){
      assert.equal((await dispatch()).status,'busy');
      await queue.enqueue(v);
      throw Error('lost receipt');
    }}});
    await assert.rejects(flaky.dispatch(worker),/lost receipt/);
    assert.deepEqual(await dispatch(),{status:'queued',duplicate:true});
    assert.equal((await dispatch()).status,'idle');
    const first=await queue.claim();
    assert.match(first.message.body,/Расписание отсутствует/);
    assert.equal(first.message.kind,'system');
    await queue.acknowledge(first);
    await sql("INSERT INTO shared_backup_capture_schedules(application_id,environment,revision,profile_id,enabled,interval_seconds,next_run_at) VALUES($1,$2,1,repeat('a',64),false,300,now())");
    assert.deepEqual((await observe()).issues,['disabled']);
    await sql("UPDATE shared_backup_capture_schedules SET enabled=true,active_backup_id=repeat('b',64),attempts=3,next_run_at=now()-interval '2 hours'"+where);
    assert.deepEqual((await observe()).issues,['capture_late','capture_retries']);
    await sql("UPDATE shared_backup_capture_schedules SET lease_token=repeat('d',64),lease_until=now()+interval '1 minute',attempts=4"+where);
    assert.deepEqual((await observe()).issues,['capture_retries']);
    await sql("UPDATE shared_backup_capture_schedules SET next_run_at=now(),attempts=0,active_backup_id=NULL,lease_token=NULL,lease_until=NULL"+where);
    await sql("INSERT INTO shared_backup_catalog(application_id,environment,backup_id,state,targets,pin,result,updated_at) VALUES($1,$2,repeat('e',64),'recorded','[\"disk\"]',jsonb_build_object('reference',jsonb_build_object('objectId',repeat('c',64),'size',35,'keyId','k'),'eligibleTargets',jsonb_build_array('disk'))::text,jsonb_build_object('reference',jsonb_build_object('objectId',repeat('c',64)),'chunkCount',0,'totalBytes',0,'results',jsonb_build_array(jsonb_build_object('target','disk','status','verified')),'completeTargets',jsonb_build_array('disk'),'allVerified',true)::text,now()-interval '3 hours')");
    await sql("INSERT INTO shared_backup_delivery_jobs(application_id,environment,backup_id,manifest_id,attempts) VALUES($1,$2,repeat('e',64),repeat('c',64),100)");
    await sql("INSERT INTO shared_backup_retry_spool(application_id,environment,backup_id,job_id,target,stream_id,chunk_index,object_id,key_id,size,ciphertext,attempts) VALUES($1,$2,repeat('e',64),repeat('f',64),'disk',repeat('a',64),0,repeat('b',64),'k',35,decode(repeat('00',35),'hex'),3)");
    await sql("INSERT INTO shared_backup_retention(application_id,environment,backup_id,manifest_id,targets,started_at) VALUES($1,$2,repeat('e',64),repeat('c',64),'[\"disk\"]',now()-interval '2 hours')");
    assert.deepEqual((await observe()).issues,['delivery_late','chunk_retries','retention_late']);
    assert.equal((await observe()).changed,false);
    await sql("UPDATE shared_backup_catalog SET updated_at=now()"+where);
    await sql("UPDATE shared_backup_retry_spool SET state='verified'"+where);
    await sql("UPDATE shared_backup_retention SET finished_at=now()"+where);
    assert.deepEqual(await observe(),{status:'clear',issues:[],changed:true});
    for(let i=0;i<5;i++) assert.equal((await dispatch()).status,'queued');
    assert.equal((await dispatch()).status,'idle');
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM shared_notification_jobs WHERE application_id=$1',[app])).rows[0].n,6);
  } finally {
    try {
      for(const table of ['shared_backup_alerts','shared_backup_health','shared_backup_retention','shared_backup_retry_spool','shared_backup_delivery_jobs','shared_backup_catalog','shared_backup_capture_schedules','shared_notification_jobs'])
        await pool.query('DELETE FROM '+table+' WHERE application_id=$1',[app]);
    } finally {await pool.end();}
  }
});
