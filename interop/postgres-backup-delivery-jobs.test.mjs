import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import pg from 'pg';
import {createBackupStorageRouter} from '../packages/backup-core/index.js';
import {createBackupChunkCodec} from '../packages/backup-core/encrypted-chunks.js';
import {createBackupManifestCodec} from '../packages/backup-core/manifest.js';
import {createPostgresBackupCatalog} from '../packages/backup-core/postgres-catalog.js';
import {createPostgresBackupRetrySpool} from '../packages/backup-core/postgres-retry-spool.js';
import {createBackupRetryWorker} from '../packages/backup-core/retry-worker.js';
import {createQueuedBackupProducer} from '../packages/backup-core/queued-producer.js';
import {createBackupSnapshotCoordinator} from '../packages/backup-core/snapshot-coordinator.js';
import {createPostgresBackupDeliveryJobs} from '../packages/backup-core/postgres-delivery-jobs.js';
import {createBackupDeliveryRunner} from '../packages/backup-core/delivery-runner.js';
import {createKeyProvider} from '../packages/security-core/key-provider.js';

test('durable delivery jobs reclaim expired leases and resume staged snapshots',async()=>{
  if(!process.env.TEST_PG_URL)throw Error('TEST_PG_URL required');
  const pool=new pg.Pool({connectionString:process.env.TEST_PG_URL});
  const base={applicationId:'delivery-'+randomBytes(8).toString('hex'),environment:'test'},c={...base,backupId:randomBytes(32).toString('hex')};
  const targets=['first','second'];let allowed=true;
  const authorize=v=>allowed&&v.applicationId===base.applicationId;
  const chunkCodec=createBackupChunkCodec({keyProvider:createKeyProvider({activeKeyId:'backup',resolveKey:()=>Buffer.alloc(32,8)})});
  const manifestCodec=createBackupManifestCodec({chunkCodec});
  const catalog=()=>createPostgresBackupCatalog({pool,manifestCodec,authorize});
  const spool=()=>createPostgresBackupRetrySpool({pool,chunkCodec,authorize});
  const jobs=()=>createPostgresBackupDeliveryJobs({pool,catalog:catalog(),authorize});
  function storage(){
    const objects=new Map();
    return {online:false,objects,put(v){if(!this.online)throw Error('offline');const old=objects.get(v.objectId);if(old){assert.deepEqual(old,v.bytes);return 'exists';}objects.set(v.objectId,Buffer.from(v.bytes));return 'stored';},get(v){if(!this.online||!objects.has(v.objectId))throw Error('missing');return Buffer.from(objects.get(v.objectId));}};
  }
  const first=storage(),second=storage(),router=createBackupStorageRouter({targets:{first,second},authorize});
  const capture=()=>createQueuedBackupProducer({spool:spool(),catalog:catalog(),chunkCodec,manifestCodec,authorize});
  const coordinator=()=>createBackupSnapshotCoordinator({catalog:catalog(),router,chunkCodec,manifestCodec,authorize});
  const runner=()=>createBackupDeliveryRunner({jobs:jobs(),catalog:catalog(),chunkWorker:createBackupRetryWorker({spool:spool(),router,authorize}),coordinator:coordinator(),authorize});
  async function due(){
    await pool.query("UPDATE shared_backup_delivery_jobs SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE application_id=$1 AND state='pending'",[base.applicationId]);
    await pool.query("UPDATE shared_backup_retry_spool SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE application_id=$1 AND state='pending'",[base.applicationId]);
  }
  try{
    for(const file of ['029_backup_catalog.sql','031_backup_retry_spool.sql','032_backup_delivery_jobs.sql']){
      const sql=await readFile(new URL('../database/postgresql/'+file,import.meta.url),'utf8');
      await pool.query(sql.replace('CREATE TABLE','CREATE TABLE IF NOT EXISTS').replace('CREATE INDEX','CREATE INDEX IF NOT EXISTS'));
    }
    await assert.rejects(jobs().enqueue(c),/Invalid backup delivery job/);
    const staged=await capture()({...c,targets,sources:[{streamId:'a'.repeat(64),kind:'files',open:()=>[Buffer.from('fixture')]},{streamId:'b'.repeat(64),kind:'opaque',open:()=>[Buffer.from('another')]}]});
    assert.equal((await jobs().enqueue({...c,delaySeconds:3600})).status,'queued');
    assert.equal((await jobs().enqueue(c)).status,'exists');
    assert.equal(await jobs().claim(base),null);
    await due();
    const [one,two]=await Promise.all([jobs().claim(base),jobs().claim(base)]);
    assert.equal([one,two].filter(Boolean).length,1);const stale=one??two;
    assert.equal(stale.manifestId,staged.reference.objectId);assert.equal(await jobs().active({...c,leaseToken:stale.leaseToken}),true);
    await assert.rejects(jobs().settle({...c,leaseToken:stale.leaseToken,completed:true}),/not complete/);
    await pool.query("UPDATE shared_backup_delivery_jobs SET lease_until=clock_timestamp()-interval '1 second' WHERE application_id=$1 AND backup_id=$2",[base.applicationId,c.backupId]);
    const fresh=await jobs().claim(base);assert.notEqual(fresh.leaseToken,stale.leaseToken);
    assert.equal(await jobs().active({...c,leaseToken:stale.leaseToken}),false);
    assert.equal(await jobs().settle({...c,leaseToken:stale.leaseToken,completed:false}),false);
    assert.equal(await jobs().settle({...c,leaseToken:fresh.leaseToken,completed:false,retryDelaySeconds:60}),true);
    assert.equal((await jobs().read(c)).state,'pending');assert.equal(Object.hasOwn(await jobs().read(c),'leaseToken'),false);
    assert.equal(await jobs().claim(base),null);assert.equal(await jobs().claim({...base,environment:'other'}),null);
    await due();assert.equal((await runner()(base)).status,'retry');
    assert.equal(first.objects.size+second.objects.size,0);
    first.online=true;await due();assert.equal((await runner()(base)).status,'progress');
    assert.equal(first.objects.has(staged.reference.objectId),false);
    second.online=true;
    let done;
    for(let i=0;i<8;i++){await due();done=await runner()(base);if(done.status==='completed')break;assert.ok(['progress','retry'].includes(done.status));}
    assert.equal(done.status,'completed');
    assert.equal((await jobs().read(c)).state,'completed');assert.equal((await catalog().read(c)).result.allVerified,true);
    assert.deepEqual(first.objects.get(staged.reference.objectId),second.objects.get(staged.reference.objectId));
    assert.equal((await runner()(base)).status,'idle');
    // Simulate process loss after catalog completion but before delivery-job settlement.
    const empty={...base,backupId:randomBytes(32).toString('hex')};
    await capture()({...empty,targets,sources:[{streamId:'a'.repeat(64),kind:'opaque',open:()=>[]}]});
    await jobs().enqueue(empty);
    const leased=await jobs().claim(base);assert.equal(leased.backupId,empty.backupId);
    assert.equal((await coordinator()(empty)).status,'recorded');
    await pool.query("UPDATE shared_backup_delivery_jobs SET lease_until=clock_timestamp()-interval '1 second' WHERE application_id=$1 AND backup_id=$2",[base.applicationId,empty.backupId]);
    assert.equal((await runner()(base)).status,'completed');
    assert.equal((await jobs().read(empty)).state,'completed');
    allowed=false;await assert.rejects(runner()(base),/denied/);
  }finally{
    try{for(const t of ['shared_backup_delivery_jobs','shared_backup_retry_spool','shared_backup_catalog'])await pool.query('DELETE FROM '+t+' WHERE application_id=$1',[base.applicationId]);}finally{await pool.end();}
  }
});
