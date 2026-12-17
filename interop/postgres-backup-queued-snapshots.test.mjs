import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import pg from 'pg';
import {createBackupStorageRouter} from '../packages/backup-core/index.js';
import {createBackupChunkCodec,MAX_BACKUP_PLAINTEXT_BYTES} from '../packages/backup-core/encrypted-chunks.js';
import {createBackupManifestCodec} from '../packages/backup-core/manifest.js';
import {createPostgresBackupCatalog} from '../packages/backup-core/postgres-catalog.js';
import {createPostgresBackupRetrySpool} from '../packages/backup-core/postgres-retry-spool.js';
import {createBackupRetryWorker} from '../packages/backup-core/retry-worker.js';
import {createQueuedBackupProducer} from '../packages/backup-core/queued-producer.js';
import {createBackupSnapshotCoordinator} from '../packages/backup-core/snapshot-coordinator.js';
import {createKeyProvider} from '../packages/security-core/key-provider.js';

test('capture with every target offline, retry exact bytes, verify and publish manifest last',async()=>{
  if(!process.env.TEST_PG_URL)throw Error('TEST_PG_URL required');
  const pool=new pg.Pool({connectionString:process.env.TEST_PG_URL});
  const c={applicationId:'snapshot-'+randomBytes(8).toString('hex'),environment:'test',backupId:randomBytes(32).toString('hex')};
  const targets=['first','second'];let allowed=true;
  const authorize=v=>allowed&&v.applicationId===c.applicationId;
  const chunkCodec=createBackupChunkCodec({keyProvider:createKeyProvider({activeKeyId:'backup',resolveKey:()=>Buffer.alloc(32,9)})});
  const manifestCodec=createBackupManifestCodec({chunkCodec});
  const catalog=()=>createPostgresBackupCatalog({pool,manifestCodec,authorize});
  const spool=()=>createPostgresBackupRetrySpool({pool,chunkCodec,authorize});
  const adapter=()=>{
    const objects=new Map(),writes=[];
    return {objects,writes,online:false,put(v){
      if(!this.online)throw Error('offline');
      const old=objects.get(v.objectId);
      if(old){assert.deepEqual(old,v.bytes);return 'exists';}
      objects.set(v.objectId,Buffer.from(v.bytes));writes.push(v.objectId);return 'stored';
    },get(v){if(!this.online||!objects.has(v.objectId))throw Error('missing');return Buffer.from(objects.get(v.objectId));}};
  };
  const first=adapter(),second=adapter();
  const router=createBackupStorageRouter({targets:{first,second},authorize});
  const capture=()=>createQueuedBackupProducer({spool:spool(),catalog:catalog(),chunkCodec,manifestCodec,authorize});
  const complete=()=>createBackupSnapshotCoordinator({catalog:catalog(),router,chunkCodec,manifestCodec,authorize});
  const worker=()=>createBackupRetryWorker({spool:spool(),router,authorize});
  async function drain(target){
    for(let i=0;i<5;i++){const r=await worker()({...c,target});if(r.status==='idle')return;assert.equal(r.status,'verified');}
    assert.fail('Spool did not drain');
  }
  try{
    for(const file of ['029_backup_catalog.sql','031_backup_retry_spool.sql']){
      const sql=await readFile(new URL('../database/postgresql/'+file,import.meta.url),'utf8');
      await pool.query(sql.replace('CREATE TABLE','CREATE TABLE IF NOT EXISTS').replace('CREATE INDEX','CREATE INDEX IF NOT EXISTS'));
    }
    const input={...c,targets,sources:[{streamId:'a'.repeat(64),kind:'files',open:()=>[Buffer.alloc(MAX_BACKUP_PLAINTEXT_BYTES,3),Buffer.from('last bytes')]},{streamId:'b'.repeat(64),kind:'opaque',open:()=>[]}]};
    const staged=await capture()(input);
    assert.equal(staged.status,'staged');assert.equal(staged.chunkCount,2);assert.equal(staged.totalBytes,MAX_BACKUP_PLAINTEXT_BYTES+10);
    assert.equal(staged.allVerified,false);assert.equal(first.writes.length+second.writes.length,0);
    const saved=await catalog().read(c);assert.equal(saved.state,'pinned');
    const manifest=manifestCodec.open({...c,reference:saved.pin.reference,bytes:saved.pin.bytes});
    assert.equal(manifest.streams[1].chunks.length,0);
    const rows=(await pool.query('SELECT target,chunk_index,ciphertext,object_id FROM shared_backup_retry_spool WHERE application_id=$1 AND backup_id=$2 ORDER BY chunk_index,target',[c.applicationId,c.backupId])).rows;
    assert.equal(rows.length,4);assert.deepEqual(rows[0].ciphertext,rows[1].ciphertext);assert.deepEqual(rows[2].ciphertext,rows[3].ciphertext);
    assert.equal(rows[0].object_id,manifest.streams[0].chunks[0].objectId);assert.equal(rows[2].object_id,manifest.streams[0].chunks[1].objectId);
    await assert.rejects(capture()(input),/ID unavailable/);
    let status=await complete()(c);assert.equal(status.status,'pending');assert.deepEqual(status.result.completeTargets,[]);
    const mid=staged.reference.objectId;
    assert.equal(first.objects.has(mid)||second.objects.has(mid),false);
    assert.equal((await worker()({...c,target:'second'})).status,'retry');
    first.online=true;
    assert.equal((await worker()({...c,target:'first'})).status,'verified');
    status=await complete()(c);assert.equal(status.status,'pending');assert.equal(first.objects.has(mid),false);
    await drain('first');
    // Corrupt readback despite prior verified queue state; coordinator must fail closed.
    const ref=manifest.streams[0].chunks[0],original=first.objects.get(ref.objectId);
    first.objects.set(ref.objectId,Buffer.alloc(ref.size,0));
    status=await complete()(c);assert.equal(status.status,'pending');assert.equal(first.objects.has(mid),false);
    first.objects.set(ref.objectId,original);
    status=await complete()(c);assert.deepEqual(status.result.completeTargets,['first']);
    assert.equal(first.writes.at(-1),mid);assert.deepEqual(first.objects.get(mid),saved.pin.bytes);
    assert.equal(second.objects.has(mid),false);assert.equal((await catalog().read(c)).state,'pinned');
    second.online=true;
    await pool.query("UPDATE shared_backup_retry_spool SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE application_id=$1 AND backup_id=$2",[c.applicationId,c.backupId]);
    await drain('second');
    status=await complete()(c);assert.equal(status.status,'recorded');assert.equal(status.freshVerification,true);assert.equal(status.result.allVerified,true);
    assert.equal(second.writes.at(-1),mid);assert.deepEqual(second.objects.get(mid),saved.pin.bytes);
    const history=await complete()(c);assert.equal(history.status,'recorded');assert.equal(history.freshVerification,false);assert.equal(history.restoreVerified,false);
    const interrupted={...c,backupId:randomBytes(32).toString('hex')};
    await assert.rejects(capture()({...interrupted,targets,sources:[{streamId:'a'.repeat(64),kind:'files',open:function*(){yield Buffer.alloc(MAX_BACKUP_PLAINTEXT_BYTES,1);throw Error('source stopped');}}]}),/source stopped/);
    assert.equal((await catalog().read(interrupted)).state,'reserved');assert.equal((await complete()(interrupted)).status,'not-ready');
    assert.equal((await complete()({...c,environment:'other'})).status,'not-ready');
    allowed=false;await assert.rejects(complete()(c),/denied/);
  }finally{
    try{await pool.query('DELETE FROM shared_backup_retry_spool WHERE application_id=$1',[c.applicationId]);await pool.query('DELETE FROM shared_backup_catalog WHERE application_id=$1',[c.applicationId]);}finally{await pool.end();}
  }
});
