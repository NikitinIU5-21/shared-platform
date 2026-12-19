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

import {createBackupRetirementWitness,createIndependentBackupRecoveryGuard} from '../packages/backup-core/retirement-witness.js';
import {createPostgresRetirementReplication} from '../packages/backup-core/postgres-retirement-replication.js';
import {createPostgresBackupRecoveryGuard} from '../packages/backup-core/postgres-recovery-guard.js';
import {createPostgresBackupDisasterAudit} from '../packages/backup-core/postgres-disaster-audit.js';
import {createPostgresBackupRetention} from '../packages/backup-core/postgres-retention.js';
import {withPostgresPreservationGuard,createPostgresPreservationHoldStore} from '../packages/backup-core/postgres-control-adapters.js';
import {createPostgresBackupRecoveryEvidence} from '../packages/backup-core/postgres-recovery-evidence.js';
import {createFilesystemBackupStorage,createFilesystemBackupRemover} from '../packages/backup-core/filesystem-store.js';
import {mkdtemp,rm,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

test('retention previews, protects, fences concurrent ticks and resumes partial removal',async()=>{
  if(!process.env.TEST_PG_URL)throw Error('TEST_PG_URL required');
  const pool=new pg.Pool({connectionString:process.env.TEST_PG_URL});
  const base={applicationId:'delivery-'+randomBytes(8).toString('hex'),environment:'test'},c={...base,backupId:randomBytes(32).toString('hex')};
  const targets=['disk'];let allowed=true;
  const authorize=v=>allowed&&v.applicationId===base.applicationId;
  const chunkCodec=createBackupChunkCodec({keyProvider:createKeyProvider({activeKeyId:'backup',resolveKey:()=>Buffer.alloc(32,8)})});
  const manifestCodec=createBackupManifestCodec({chunkCodec});
  const catalog=()=>createPostgresBackupCatalog({pool,manifestCodec,authorize});
  const spool=()=>createPostgresBackupRetrySpool({pool,chunkCodec,authorize});
  const jobs=()=>createPostgresBackupDeliveryJobs({pool,catalog:catalog(),authorize});
  const rootDir=await mkdtemp(join(tmpdir(),'retention-'));
  const disk=createFilesystemBackupStorage({rootDir});
  const remover=createFilesystemBackupRemover({rootDir});
  assert.equal(disk.removeVerified,undefined);
  const router=createBackupStorageRouter({targets:{disk},authorize});
  const capture=()=>createQueuedBackupProducer({spool:spool(),catalog:catalog(),chunkCodec,manifestCodec,authorize});
  const coordinator=()=>createBackupSnapshotCoordinator({catalog:catalog(),router,chunkCodec,manifestCodec,authorize});
  const runner=()=>createBackupDeliveryRunner({jobs:jobs(),catalog:catalog(),chunkWorker:createBackupRetryWorker({spool:spool(),router,authorize}),coordinator:coordinator(),authorize});
  async function due(){
    await pool.query("UPDATE shared_backup_delivery_jobs SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE application_id=$1 AND state='pending'",[base.applicationId]);
    await pool.query("UPDATE shared_backup_retry_spool SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE application_id=$1 AND state='pending'",[base.applicationId]);
  }
  try{
    for(const file of ['029_backup_catalog.sql','031_backup_retry_spool.sql','032_backup_delivery_jobs.sql','034_backup_retention.sql','036_backup_recovery_drills.sql','039_backup_control_sources.sql','040_backup_control_audit_holds_enforcement.sql']){
      const sql=await readFile(new URL('../database/postgresql/'+file,import.meta.url),'utf8');
      await pool.query(sql.replaceAll('CREATE TABLE','CREATE TABLE IF NOT EXISTS').replaceAll('CREATE INDEX','CREATE INDEX IF NOT EXISTS'));
    }
    const policy={...base,keepLast:1,keepDays:30};
    let hold=true,fail=true,other,offline=true;
    const replica=(remote=false)=>{const objects=new Map();return {async put(v){if(remote&&offline)throw Error('offline');const k=JSON.stringify([v.applicationId,v.environment,v.backupId]);const existing=objects.get(k);if(existing&&!existing.equals(v.bytes))throw Error('conflict');objects.set(k,Buffer.from(v.bytes));return existing?'exists':'stored';},async lookup(v){if(remote&&offline)throw Error('offline');return objects.get(JSON.stringify([v.applicationId,v.environment,v.backupId]))??null;}};};
    const retirementWitness=createBackupRetirementWitness({stores:{one:replica(),two:replica(true)},key:Buffer.alloc(32,4),authorize});
    const requiredChecks=['stream-integrity','isolated-import','application-smoke'];
    const evidence=createPostgresBackupRecoveryEvidence({...base,pool,manifestCodec,authorize,policyId:'d'.repeat(64),requiredChecks});
    const stores={disk:{async removeVerified(v){
      assert.equal((await retirementWitness.inspect(v)).status,'marked');
      if(fail){
        fail=false;
        other=await tick(policy);
        remover.removeVerified(v);
        throw Error('interrupted');
      }
      return remover.removeVerified(v);
    }}};
    const tick=createPostgresBackupRetention({pool,manifestCodec,authorize,stores,
      canExpire:()=>!hold,restoreVerified:evidence.isVerified,retirementWitness,
      preservationGuard:withPostgresPreservationGuard});
    async function add(age,kind='files'){
      const scope={...base,backupId:randomBytes(32).toString('hex')};
      await capture()({...scope,targets,sources:[{streamId:'a'.repeat(64),kind,open:()=>[Buffer.from('fixture')]}]});
      await jobs().enqueue(scope);
      await due();
      assert.equal((await runner()(base)).status,'progress');
      await due();
      assert.equal((await runner()(base)).status,'completed');
      await pool.query("UPDATE shared_backup_catalog SET created_at=now()-$3::int*interval '1 day',updated_at=now()-$3::int*interval '1 day' WHERE application_id=$1 AND backup_id=$2",[base.applicationId,scope.backupId,age]);
      return scope;
    }
    const oldest=await add(90);
    await add(60,'configuration');
    hold=false;
    assert.equal((await tick(policy)).status,'idle');
    await add(2);
    const latest=await add(1);
    assert.equal((await tick({...policy,keepLast:3})).status,'idle');
    assert.equal((await tick({...policy,keepDays:100})).status,'idle');
    await assert.rejects(tick({...policy,keepLast:0}));
    hold=true;
    assert.equal((await tick({...policy,apply:true})).status,'idle');
    hold=false;
    assert.equal((await tick(policy)).status,'idle');
    // Simulate the trusted test verifier's report. Actual fixture imports are tested
    // separately in backup-database-dumps.test.mjs.
    const report=await evidence.begin(latest);
    await evidence.finish({...latest,...report,results:requiredChecks.map(checkId=>({checkId,passed:true}))});
    const recordDisaster=createPostgresBackupDisasterAudit({pool,authorize});
    const attempt={...latest,attemptId:randomBytes(32).toString('hex'),outcome:'started'};
    const duplicates=await Promise.all([recordDisaster(attempt),recordDisaster(attempt)]);
    assert.deepEqual(duplicates.map(v=>v.status).sort(),['existing','recorded']);
    assert.equal(duplicates[0].eventId,duplicates[1].eventId);
    await assert.rejects(recordDisaster({...attempt,actorRef:'f'.repeat(64)}),/conflict/);
    const failed=await recordDisaster({...attempt,outcome:'failed'});
    assert.notEqual(failed.eventId,duplicates[0].eventId);
    const retry=await recordDisaster({...attempt,attemptId:randomBytes(32).toString('hex')});
    assert.notEqual(retry.eventId,duplicates[0].eventId);
    const auditRows=await pool.query("SELECT event_type FROM shared_backup_control_audit WHERE application_id=$1 AND environment=$2 AND subject_id=$3 AND event_type LIKE 'disaster-%'",[base.applicationId,base.environment,latest.backupId]);
    assert.deepEqual(auditRows.rows.map(r=>r.event_type).sort(),['disaster-failed','disaster-started','disaster-started']);
    const recoveryGuard=createPostgresBackupRecoveryGuard({pool,authorize});
    await recoveryGuard(latest,async assertActive=>{
      await assertActive();
      assert.equal((await tick({...policy,apply:true})).status,'busy');
      await assert.rejects(recoveryGuard(latest,async()=>assert.fail('duplicate recovery entered')),/busy/);
    });
    await assert.rejects(recoveryGuard(latest,async()=>{throw Error('synthetic interruption');}),/synthetic interruption/);
    assert.equal(await recoveryGuard(latest,async()=>true),true);
    const preview=await tick(policy);
    assert.equal(preview.status,'preview');
    assert.equal(preview.backupId,oldest.backupId);
    assert.equal((await readdir(rootDir)).length,8);
    const holdStore=createPostgresPreservationHoldStore({pool,authorize});
    const held=await holdStore.create({...oldest,reasonCode:'legal-hold',actor:'synthetic-retention-test'});
    assert.equal((await tick({...policy,apply:true})).status,'held');
    assert.equal((await readdir(rootDir)).length,8);
    assert.equal((await holdStore.release({...base,holdId:held.holdId,actor:'synthetic-retention-test'})).released,true);
    // Remote marker unavailable: local intent is durable but no object may be removed.
    assert.equal((await tick({...policy,apply:true})).status,'paused');
    assert.equal((await readdir(rootDir)).length,8);
    assert.equal((await retirementWitness.inspect(oldest)).status,'marked');
    await assert.rejects(()=>holdStore.create({...oldest,reasonCode:'late-hold',actor:'synthetic-retention-test'}),/Retention already started/);
    offline=false;
    await assert.rejects(tick({...policy,apply:true}),/interrupted/);
    assert.equal(other.status,'busy');
    assert.equal((await readdir(rootDir)).length,7);
    hold=true;
    assert.equal((await tick({...policy,apply:true})).status,'paused');
    hold=false;
    const expired=await tick({...policy,apply:true});
    assert.equal(expired.status,'expired');
    assert.equal(expired.resume,true);
    await assert.rejects(recoveryGuard(oldest,async()=>assert.fail('retired recovery entered')),/retiring or retired/);
    assert.equal((await readdir(rootDir)).length,6);
    assert.equal((await tick({...policy,apply:true})).status,'idle');
    assert.equal((await pool.query('SELECT 1 FROM shared_backup_retry_spool WHERE application_id=$1 AND backup_id=$2',[base.applicationId,oldest.backupId])).rowCount,0);
    const saved=await catalog().read(latest);
    assert.deepEqual(disk.get({...latest,...saved.pin.reference,maxBytes:saved.pin.reference.size}),saved.pin.bytes);
    assert.equal((await catalog().read(oldest)).state,'recorded');
    // Backfill the durable local ledger, including completed entries, into a new
    // independent witness roster under an externally held maintenance fence.
    const recovered=createBackupRetirementWitness({stores:{one:replica(),two:replica()},key:Buffer.alloc(32,4),authorize});
    const replicate=createPostgresRetirementReplication({pool,witness:recovered,authorize,assertMaintenance:()=>true});
    assert.equal((await recovered.inspect(oldest)).status,'absent');
    assert.deepEqual(await replicate({...base,limit:1}),{replicated:1,nextAfter:null,coverage:'page-only'});
    assert.equal((await recovered.inspect(oldest)).status,'marked');
    const guard=createIndependentBackupRecoveryGuard({witness:recovered,authorize,withMaintenanceBarrier:async(c,fn)=>fn(async()=>{}),assertCoverage:()=>true});
    await assert.rejects(guard(oldest,async()=>{}),/marked/);
    assert.equal(await guard(latest,async()=>true),true);
    allowed=false;
    await assert.rejects(tick(policy),/denied/);
  }finally{
    await rm(rootDir,{recursive:true,force:true});
    try{for(const t of ['shared_backup_recovery_drills','shared_backup_retention','shared_backup_delivery_jobs','shared_backup_retry_spool'])
      await pool.query('DELETE FROM '+t+' WHERE application_id=$1',[base.applicationId]);}finally{await pool.end();}
  }
});
