import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import pg from 'pg';
import {createBackupChunkCodec} from '../packages/backup-core/encrypted-chunks.js';
import {createBackupManifestCodec} from '../packages/backup-core/manifest.js';
import {createPostgresBackupCatalog} from '../packages/backup-core/postgres-catalog.js';
import {createPostgresBackupRetrySpool} from '../packages/backup-core/postgres-retry-spool.js';
import {createQueuedBackupProducer} from '../packages/backup-core/queued-producer.js';
import {createPostgresBackupDeliveryJobs} from '../packages/backup-core/postgres-delivery-jobs.js';
import {createPostgresBackupCaptureSchedules} from '../packages/backup-core/postgres-capture-schedules.js';
import {createBackupCaptureScheduleRunner} from '../packages/backup-core/capture-schedule-runner.js';
import {createKeyProvider} from '../packages/security-core/key-provider.js';

test('capture schedule persists due run, replaces interrupted capture and reconciles pinned snapshots',async()=>{
  if(!process.env.TEST_PG_URL)throw Error('TEST_PG_URL required');
  const pool=new pg.Pool({connectionString:process.env.TEST_PG_URL});
  const base={applicationId:'schedule-'+randomBytes(8).toString('hex'),environment:'test'},profileId='c'.repeat(64),targets=['disk'];
  let allowed=true,captureCalls=0,failEnqueue=true;
  const authorize=v=>allowed&&v.applicationId===base.applicationId;
  const chunkCodec=createBackupChunkCodec({keyProvider:createKeyProvider({activeKeyId:'backup',resolveKey:()=>Buffer.alloc(32,8)})});
  const manifestCodec=createBackupManifestCodec({chunkCodec});
  const catalog=()=>createPostgresBackupCatalog({pool,manifestCodec,authorize});
  const spool=()=>createPostgresBackupRetrySpool({pool,chunkCodec,authorize});
  const jobs=()=>createPostgresBackupDeliveryJobs({pool,catalog:catalog(),authorize});
  const schedules=()=>createPostgresBackupCaptureSchedules({pool,catalog:catalog(),deliveryJobs:jobs(),authorize});
  const capture=()=>createQueuedBackupProducer({spool:spool(),catalog:catalog(),chunkCodec,manifestCodec,authorize});
  const plan=()=>({profileId,targets,sources:[{streamId:'a'.repeat(64),kind:'files',open:()=>[Buffer.from('fixture')]}]});
  const runner=()=>createBackupCaptureScheduleRunner({schedules:schedules(),catalog:catalog(),deliveryJobs:{async enqueue(v){if(failEnqueue){failEnqueue=false;throw Error('simulated outage after pin');}return jobs().enqueue(v);}},capture:async v=>{captureCalls++;return capture()(v);},resolveProfile:async v=>{assert.equal(v.profileId,profileId);return plan();},authorize});
  const due=()=>pool.query("UPDATE shared_backup_capture_schedules SET next_run_at=clock_timestamp()-interval '1 second' WHERE application_id=$1 AND environment=$2",[base.applicationId,base.environment]);
  const expire=()=>pool.query("UPDATE shared_backup_capture_schedules SET lease_until=clock_timestamp()-interval '1 second' WHERE application_id=$1 AND environment=$2",[base.applicationId,base.environment]);
  try{
    for(const file of ['029_backup_catalog.sql','031_backup_retry_spool.sql','032_backup_delivery_jobs.sql','033_backup_capture_schedules.sql']){
      const sql=await readFile(new URL('../database/postgresql/'+file,import.meta.url),'utf8');
      await pool.query(sql.replace('CREATE TABLE','CREATE TABLE IF NOT EXISTS').replace('CREATE INDEX','CREATE INDEX IF NOT EXISTS'));
    }
    const config={...base,profileId,intervalSeconds:300,enabled:false,expectedRevision:0};
    assert.equal(await schedules().configure(config),true);
    assert.equal(await schedules().configure(config),false);
    assert.equal(await schedules().claim(base),null);
    assert.equal(await schedules().configure({...config,enabled:true,expectedRevision:1,initialDelaySeconds:3600}),true);
    assert.equal(await schedules().configure({...config,enabled:true,expectedRevision:1}),false);
    assert.equal(await schedules().claim(base),null);await due();
    const [a,b]=await Promise.all([schedules().claim(base),schedules().claim(base)]);
    assert.equal([a,b].filter(Boolean).length,1);const stale=a??b;
    assert.equal(stale.revision,2);
    await assert.rejects(schedules().settle({...stale,queued:true}),/no durable delivery job/);
    assert.equal(await schedules().configure({...config,expectedRevision:2}),false);
    assert.equal(await catalog().reserveId({...base,backupId:stale.backupId,targets}),true);
    await expire();
    const fresh=await schedules().claim(base);assert.equal(fresh.backupId,stale.backupId);assert.notEqual(fresh.leaseToken,stale.leaseToken);
    assert.equal(await schedules().active(stale),false);assert.equal(await schedules().settle({...stale,queued:false}),false);
    assert.equal(await schedules().settle({...fresh,queued:false,retryDelaySeconds:60}),true);
    await due();
    const failed=await runner()(base);
    assert.equal(failed.status,'retry');assert.notEqual(failed.backupId,stale.backupId);assert.equal(captureCalls,1);
    let status=await schedules().read(base);
    assert.equal(status.activeBackupId,failed.backupId);assert.equal(status.lastAbandonedBackupId,stale.backupId);
    assert.equal((await catalog().read({...base,backupId:stale.backupId})).state,'reserved');
    assert.equal((await catalog().read({...base,backupId:failed.backupId})).state,'pinned');
    assert.equal(await jobs().read({...base,backupId:failed.backupId}),null);
    assert.equal(Object.hasOwn(status,'leaseToken'),false);assert.equal((await runner()(base)).status,'idle');
    await due();
    const queued=await runner()(base);assert.equal(queued.status,'queued');assert.equal(queued.backupId,failed.backupId);assert.equal(captureCalls,1);
    assert.equal((await jobs().read({...base,backupId:queued.backupId})).state,'pending');
    status=await schedules().read(base);
    assert.equal(status.activeBackupId,null);assert.equal(status.lastQueuedBackupId,queued.backupId);assert.equal(status.attempts,0);
    assert.ok(Date.parse(status.nextRunAt)-Date.parse(status.lastQueuedAt)>=299000);
    assert.equal((await runner()(base)).status,'idle');
    // Simulate process loss after enqueue but before schedule settlement.
    await due();const next=await schedules().claim(base);assert.notEqual(next.backupId,queued.backupId);
    const p=plan();await capture()({...base,backupId:next.backupId,targets:p.targets,sources:p.sources});
    await jobs().enqueue({...base,backupId:next.backupId});await expire();
    const reconciled=await runner()(base);assert.equal(reconciled.status,'queued');assert.equal(reconciled.backupId,next.backupId);assert.equal(captureCalls,1);
    assert.equal(await schedules().configure({...config,expectedRevision:2,enabled:false}),true);
    await due();assert.equal((await runner()(base)).status,'idle');
    assert.equal((await schedules().read(base)).revision,3);
    assert.equal(await schedules().claim({...base,environment:'other'}),null);
    allowed=false;await assert.rejects(runner()(base),/denied/);
  }finally{
    try{for(const t of ['shared_backup_capture_schedules','shared_backup_delivery_jobs','shared_backup_retry_spool','shared_backup_catalog'])await pool.query('DELETE FROM '+t+' WHERE application_id=$1',[base.applicationId]);}finally{await pool.end();}
  }
});
