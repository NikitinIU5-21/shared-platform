import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomBytes,createHash} from 'node:crypto';
import pg from 'pg';
import {createBackupStorageRouter} from '../packages/backup-core/index.js';
import {createBackupChunkCodec} from '../packages/backup-core/encrypted-chunks.js';
import {createBackupManifestCodec} from '../packages/backup-core/manifest.js';
import {createKeyProvider} from '../packages/security-core/key-provider.js';
import {createPostgresBackupCatalog} from '../packages/backup-core/postgres-catalog.js';
import {createPostgresBackupDeliveryJobs} from '../packages/backup-core/postgres-delivery-jobs.js';
import {createPostgresCheckpointedBackupCoordinator} from '../packages/backup-core/postgres-completion-coordinator.js';
import {createBackupDeliveryRunner} from '../packages/backup-core/delivery-runner.js';

test('bounded completion resumes authenticated prefix, rejects stale leases and publishes manifests last',async()=>{
  if(!process.env.TEST_PG_URL)throw Error('TEST_PG_URL required');
  const pool=new pg.Pool({connectionString:process.env.TEST_PG_URL});
  const base={applicationId:'completion-'+randomBytes(8).toString('hex'),environment:'test'},c={...base,backupId:randomBytes(32).toString('hex')};
  let allowed=true,expireOnRead=false;
  const authorize=v=>allowed&&v.applicationId===c.applicationId;
  const chunkCodec=createBackupChunkCodec({keyProvider:createKeyProvider({activeKeyId:'backup',resolveKey:()=>Buffer.alloc(32,9)})});
  const manifestCodec=createBackupManifestCodec({chunkCodec});
  const catalog=()=>createPostgresBackupCatalog({pool,manifestCodec,authorize});
  const jobs=()=>createPostgresBackupDeliveryJobs({pool,catalog:catalog(),authorize});
  const all=['first','second'],profileId='d'.repeat(64),streamId='a'.repeat(64);
  async function expire(){await pool.query("UPDATE shared_backup_delivery_jobs SET lease_until=clock_timestamp()-interval '1 second' WHERE application_id=$1 AND state='leased'",[c.applicationId]);}
  async function due(){await pool.query("UPDATE shared_backup_delivery_jobs SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE application_id=$1 AND state='pending'",[c.applicationId]);}
  const objects=[new Map(),new Map()],trace=[[],[]],writes=[[],[]];
  const adapters=all.map((target,i)=>({
    async put(v){const old=objects[i].get(v.objectId);if(old){assert.deepEqual(old,v.bytes);return 'exists';}writes[i].push(v.objectId);objects[i].set(v.objectId,Buffer.from(v.bytes));return 'stored';},
    async get(v){trace[i].push(v.objectId);if(expireOnRead){expireOnRead=false;await expire();}if(!objects[i].has(v.objectId))throw Error('missing');return Buffer.from(objects[i].get(v.objectId));}
  }));
  const router=createBackupStorageRouter({targets:Object.fromEntries(all.map((t,i)=>[t,adapters[i]])),authorize});
  const coordinator=(batchSize=2,profile=profileId)=>createPostgresCheckpointedBackupCoordinator({pool,router,manifestCodec,chunkCodec,authorize,profileId:profile,batchSize});
  const runner=(batchSize=1)=>createBackupDeliveryRunner({jobs:jobs(),catalog:catalog(),chunkWorker:async()=>({status:'idle'}),coordinator:coordinator(batchSize),authorize});
  const position=async()=>{const r=(await pool.query('SELECT target_index,next_chunk FROM shared_backup_completion_checkpoints WHERE application_id=$1 AND backup_id=$2',[c.applicationId,c.backupId])).rows[0];return [r.target_index,r.next_chunk];};
  try{
    for(const file of ['029_backup_catalog.sql','032_backup_delivery_jobs.sql','038_backup_completion_checkpoints.sql']){
      const sql=await readFile(new URL('../database/postgresql/'+file,import.meta.url),'utf8');
      await pool.query(sql.replace('CREATE TABLE','CREATE TABLE IF NOT EXISTS').replace('CREATE INDEX','CREATE INDEX IF NOT EXISTS'));
    }
    const plaintexts=['one','two','three'].map(x=>Buffer.from(x));
    const ciphertexts=plaintexts.map((bytes,index)=>chunkCodec.encrypt({...c,streamId,index,bytes}));
    const chunks=ciphertexts.map((bytes,i)=>({objectId:createHash('sha256').update(bytes).digest('hex'),size:bytes.length,plainSize:plaintexts[i].length,keyId:'backup'}));
    for(let i=0;i<chunks.length;i++)for(const target of objects)target.set(chunks[i].objectId,ciphertexts[i]);
    const m=manifestCodec.seal({...c,streams:[{streamId,kind:'files',chunks}]});
    assert.equal(await catalog().reserveId({...c,targets:all}),true);
    assert.equal(await catalog().pinManifest({...c,reference:m.reference,bytes:m.bytes,eligibleTargets:all}),true);
    await jobs().enqueue(c);
    const stale=await jobs().claim(base);
    let r=await coordinator()({...c,leaseToken:stale.leaseToken});
    assert.equal(r.status,'progress');assert.equal(r.verifiedOperations,2);assert.deepEqual(await position(),[0,2]);
    assert.deepEqual(trace[0],chunks.slice(0,2).map(x=>x.objectId));assert.deepEqual(writes,[[],[]]);
    await expire();
    const fresh=await jobs().claim(base);
    assert.notEqual(fresh.leaseToken,stale.leaseToken);
    assert.equal((await coordinator()({...c,leaseToken:stale.leaseToken})).status,'lease-lost');
    await assert.rejects(coordinator(2,'e'.repeat(64))({...c,leaseToken:fresh.leaseToken}),/Invalid completion checkpoint/);
    const last=chunks[2].objectId;
    objects[0].set(last,Buffer.alloc(chunks[2].size));
    r=await coordinator()({...c,leaseToken:fresh.leaseToken});
    assert.equal(r.status,'pending');assert.deepEqual(await position(),[0,2]);assert.equal(objects[0].has(m.reference.objectId),false);
    objects[0].set(last,ciphertexts[2]);
    r=await coordinator()({...c,leaseToken:fresh.leaseToken});
    assert.equal(r.status,'progress');assert.deepEqual(r.verifiedTargets,['first']);assert.deepEqual(await position(),[1,0]);
    assert.deepEqual(writes[0],[m.reference.objectId]);assert.deepEqual(objects[0].get(m.reference.objectId),m.bytes);
    assert.equal(trace[0].filter(x=>x===chunks[0].objectId).length,1);
    assert.equal(trace[0].filter(x=>x===chunks[1].objectId).length,1);
    // Persist successful prefix when a later object in the same batch fails.
    objects[1].set(chunks[1].objectId,Buffer.alloc(chunks[1].size));
    r=await coordinator()({...c,leaseToken:fresh.leaseToken});
    assert.equal(r.status,'pending');assert.equal(r.verifiedOperations,1);assert.deepEqual(await position(),[1,1]);
    objects[1].set(chunks[1].objectId,ciphertexts[1]);
    // Expire the lease during a successful remote read: no stale CAS.
    expireOnRead=true;
    r=await coordinator()({...c,leaseToken:fresh.leaseToken});
    assert.equal(r.status,'lease-lost');assert.deepEqual(await position(),[1,1]);
    // Fresh host tick resumes from saved position, with short progress delay.
    assert.equal((await runner()(base)).status,'progress');assert.deepEqual(await position(),[1,2]);
    await due();
    const final=await jobs().claim(base);
    r=await coordinator()({...c,leaseToken:final.leaseToken});
    assert.equal(r.status,'recorded');assert.equal(r.checkpointedVerification,true);assert.equal(r.restoreVerified,false);
    assert.deepEqual(await position(),[2,0]);assert.deepEqual(writes[1],[m.reference.objectId]);
    assert.deepEqual(objects[1].get(m.reference.objectId),m.bytes);
    assert.equal(trace[1].filter(x=>x===chunks[0].objectId).length,1);
    assert.equal((await catalog().read(c)).result.allVerified,true);
    // Crash between catalog recording and job settlement: no rescan.
    const before=trace.map(x=>x.length);
    await expire();assert.equal((await runner()(base)).status,'completed');assert.deepEqual(trace.map(x=>x.length),before);
    assert.equal((await jobs().read(c)).state,'completed');
    // Empty streams still need a separately verified manifest at each target.
    const empty={...c,backupId:randomBytes(32).toString('hex')};
    const em=manifestCodec.seal({...empty,streams:[{streamId,kind:'files',chunks:[]}]});
    assert.equal(await catalog().reserveId({...empty,targets:all}),true);
    assert.equal(await catalog().pinManifest({...empty,reference:em.reference,bytes:em.bytes,eligibleTargets:all}),true);
    await jobs().enqueue(empty);
    assert.equal((await runner()(base)).status,'progress');assert.equal(objects[0].has(em.reference.objectId),true);assert.equal(objects[1].has(em.reference.objectId),false);
    await due();assert.equal((await runner()(base)).status,'completed');assert.equal(objects[1].has(em.reference.objectId),true);
    allowed=false;await assert.rejects(runner()(base),/denied/);
  }finally{
    try{for(const t of ['shared_backup_completion_checkpoints','shared_backup_delivery_jobs','shared_backup_catalog'])
      await pool.query('DELETE FROM '+t+' WHERE application_id=$1',[c.applicationId]);}finally{await pool.end();}
  }
});
