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

import {execFileSync} from 'node:child_process';
import {mkdir,mkdtemp,writeFile,readFile as readPlain,rm,chmod} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createDatabaseDumpSource} from '../packages/backup-core/database-dump-source.js';
import {createFileArchiveSource} from '../packages/backup-core/file-archive-source.js';
import {createBackupStorageRouter} from '../packages/backup-core/index.js';
import {createFilesystemBackupStorage} from '../packages/backup-core/filesystem-store.js';
import {createBackupRetryWorker} from '../packages/backup-core/retry-worker.js';
import {createBackupSnapshotCoordinator} from '../packages/backup-core/snapshot-coordinator.js';
import {createBackupDeliveryRunner} from '../packages/backup-core/delivery-runner.js';
import {createBackupRecoveryPassport} from '../packages/backup-core/recovery-passport.js';
import {createBackupRestore} from '../packages/backup-core/restore.js';
import {createPostgresBackupRecoveryGuard} from '../packages/backup-core/postgres-recovery-guard.js';
import {createPostgresBackupRecoveryEvidence} from '../packages/backup-core/postgres-recovery-evidence.js';

test('scheduled database, photo and config backup restores from alternate storage using only passport and keys',async()=>{
  const pool = new pg.Pool({connectionString:process.env.TEST_PG_URL});
  const dir = await mkdtemp(join(tmpdir(),'dump-'));
  const base = {applicationId:'dump-'+randomBytes(8).toString('hex'),environment:'ci'};
  const profileId = 'c'.repeat(64);
  const authorize = v=>v.applicationId===base.applicationId && v.environment===base.environment;
  const chunkCodec = createBackupChunkCodec({keyProvider:createKeyProvider({activeKeyId:'test',resolveKey:()=>Buffer.alloc(32,7)})});
  const manifestCodec = createBackupManifestCodec({chunkCodec});
  const catalog = createPostgresBackupCatalog({pool,manifestCodec,authorize});
  const spool = createPostgresBackupRetrySpool({pool,chunkCodec,authorize});
  const deliveryJobs = createPostgresBackupDeliveryJobs({pool,catalog,authorize});
  const schedules = createPostgresBackupCaptureSchedules({pool,catalog,deliveryJobs,authorize});
  const capture = createQueuedBackupProducer({spool,catalog,chunkCodec,manifestCodec,authorize});
  const user = 'ci_user', database = 'dump_source', dest = 'dump_check';
  const pgfile = join(dir,'pgpass'), myfile = join(dir,'my.cnf');
  const pgEnv = {...process.env,PGPASSFILE:pgfile};
  const pgArgs = ['-h','127.0.0.1','-U',user,'-w'];
  const myArgs = ['--defaults-file='+myfile,'-h','127.0.0.1','-u',user,'-N','-B'];
  const sql = (kind,db,input)=>kind==='mysql'
    ? execFileSync('mysql',[...myArgs,db],{input}).toString().trim()
    : execFileSync('psql',[...pgArgs,'-At','-v','ON_ERROR_STOP=1',db],{env:pgEnv,input}).toString().trim();
  try {
    await writeFile(pgfile,'127.0.0.1:5432:*:ci_user:'+process.env.TEST_PG_PASSWORD+'\n',{mode:0o600});
    await writeFile(myfile,'[client]\npassword='+process.env.TEST_MYSQL_PASSWORD+'\n',{mode:0o600});
    const profiles = ['postgresql','mysql'].map((kind,i)=>({...base,kind,user,database,
      credentialFile:i?myfile:pgfile,streamId:String(i+1).repeat(64)}));
    for (const {kind} of profiles)
      sql(kind,database,"CREATE TABLE sample(id integer PRIMARY KEY, label varchar(60)); INSERT INTO sample VALUES (7,'"+kind+"-fixture');");
    const files=join(dir,'photos'),config=join(dir,'config'),stage=join(dir,'stage');
    for(const path of [files,config,stage,join(dir,'disk'),join(dir,'mirror')]) await mkdir(path,{mode:0o700});
    const photo=randomBytes(4200000);
    await writeFile(join(files,'Фото.bin'),photo);
    await writeFile(join(config,'app.json'),'{"mode":"fixture"}');
    await writeFile(join(config,'.env'),'exclude from archive');
    const fileProfiles=[
      {...base,streamId:'3'.repeat(64),rootDir:files,kind:'files'},
      {...base,streamId:'4'.repeat(64),rootDir:config,kind:'configuration',paths:['app.json']}
    ];
    const sources=[...profiles.map(createDatabaseDumpSource),...fileProfiles.map(createFileArchiveSource)];
    const run = sources=>createBackupCaptureScheduleRunner({schedules,catalog,deliveryJobs,capture,authorize,
      resolveProfile:()=>({profileId,sources,targets:['disk','mirror']})})(base);
    assert.ok(await schedules.configure({...base,profileId,expectedRevision:0,enabled:true,intervalSeconds:300}));
    const result = await run(sources);
    assert.equal(result.status,'queued');
    const scope = {...base,backupId:result.backupId};
    assert.equal((await catalog.read(scope)).state,'pinned');
    const disk=createFilesystemBackupStorage({rootDir:join(dir,'disk')});
    const mirror=createFilesystemBackupStorage({rootDir:join(dir,'mirror')});
    let offline=false,failedReads=0;
    const router=createBackupStorageRouter({authorize,targets:{disk:{put:disk.put,get(v){
      if(offline){failedReads++;throw Error('offline');}return disk.get(v);
    }},mirror}});
    const runner=createBackupDeliveryRunner({jobs:deliveryJobs,catalog,authorize,
      chunkWorker:createBackupRetryWorker({spool,router,authorize}),
      coordinator:createBackupSnapshotCoordinator({catalog,router,manifestCodec,chunkCodec,authorize})});
    let delivered;
    for(let i=0;i<16;i++){
      await pool.query("UPDATE shared_backup_delivery_jobs SET next_attempt_at=clock_timestamp() WHERE application_id=$1 AND state='pending'",[base.applicationId]);
      delivered=await runner(base);
      if(delivered.status==='completed')break;
      assert.equal(delivered.status,'progress');
    }
    assert.equal(delivered.status,'completed');
    const saved=await catalog.read(scope);
    assert.equal(saved.result.allVerified,true);
    const recoveryCodec=createBackupChunkCodec({keyProvider:createKeyProvider({activeKeyId:'recovery',resolveKey:()=>Buffer.alloc(32,9)})});
    const passportCodec=createBackupRecoveryPassport({recoveryCodec,manifestCodec,authorize});
    const passportBytes=await passportCodec.seal({...scope,record:saved});
    const migration=await readFile(new URL('../database/postgresql/034_backup_retention.sql',import.meta.url),'utf8');
    await pool.query(migration.replace('CREATE TABLE','CREATE TABLE IF NOT EXISTS'));
    // No original catalog or spool is needed by the recovery engine.
    const expectedStreams=[...profiles,...fileProfiles].map(({streamId,kind})=>({streamId,kind}));
    const withRecoveryGuard=createPostgresBackupRecoveryGuard({pool,authorize});
    const restore=createBackupRestore({router,passportCodec,manifestCodec,chunkCodec,authorize,stagingRoot:stage,expectedStreams,withRecoveryGuard});
    offline=true;
    const lock=[JSON.stringify(['backup-retention',base.applicationId,base.environment])];
    const connection=await pool.connect();
    try {
      await connection.query('SELECT pg_advisory_lock(hashtextextended($1,0))',lock);
      await assert.rejects(restore({...scope,passportBytes}),/busy/);
    } finally {
      await connection.query('SELECT pg_advisory_unlock(hashtextextended($1,0))',lock);
      connection.release();
    }
    const proofMigration=await readFile(new URL('../database/postgresql/036_backup_recovery_drills.sql',import.meta.url),'utf8');
    await pool.query(proofMigration.replace('CREATE TABLE','CREATE TABLE IF NOT EXISTS').replace('CREATE INDEX','CREATE INDEX IF NOT EXISTS'));
    // This policy is for the synthetic CI application only.
    const requiredChecks=['stream-integrity','isolated-import','application-smoke','fixture-content','gate-cutover'];
    const evidenceOptions={...base,pool,manifestCodec,authorize,policyId:'5'.repeat(64),requiredChecks};
    const evidence=createPostgresBackupRecoveryEvidence(evidenceOptions);
    const witness={...scope,manifestId:saved.pin.reference.objectId};
    assert.equal(await evidence.isVerified(witness),false);
    const drill=await evidence.begin(scope);
    assert.equal(drill.manifestId,witness.manifestId);
    assert.equal(await evidence.isVerified(witness),false);
    const restored=await restore({...scope,passportBytes});
    assert.equal(restored.status,'staged');
    assert.equal(restored.restoreVerified,false);
    assert.deepEqual(restored.targetsUsed,['mirror']);
    assert.ok(failedReads>0);
    for(const {kind,path} of restored.streams){
      if (kind==='mysql') sql(kind,dest,await readPlain(path));
      else if(kind==='postgresql') execFileSync('pg_restore',[...pgArgs,'--exit-on-error','--no-owner','--no-privileges','-d',dest,path],{env:pgEnv});
      else {
        const out=join(dir,'restored-'+kind);
        await mkdir(out);
        execFileSync('tar',['-xf',path,'-C',out]);
        if(kind==='files')assert.deepEqual(await readPlain(join(out,'Фото.bin')),photo);
        else {
          assert.equal(await readPlain(join(out,'app.json'),'utf8'),'{"mode":"fixture"}');
          await assert.rejects(readPlain(join(out,'.env')),e=>e.code==='ENOENT');
        }
        continue;
      }
      assert.equal(sql(kind,dest,'SELECT label FROM sample WHERE id=7;'),kind+'-fixture');
    }
    // The PHP fixture switches only a disposable routing pointer after isolated import.
    // The gate is independent of the backup destination and remains closed after interruption.
    console.log(execFileSync('php',[new URL('../php/maintenance-barrier/tests/restore-cutover.php',import.meta.url).pathname,dir,base.applicationId,witness.manifestId],{encoding:'utf8'}).trim());
    // The test application checks above are complete. No production attestation is made.
    const checks=requiredChecks.map(checkId=>({checkId,passed:true}));
    await assert.rejects(evidence.finish({...witness,drillId:drill.drillId,results:checks.slice(1)}));
    const passed=await evidence.finish({...witness,drillId:drill.drillId,results:checks});
    assert.equal(passed.status,'passed');
    assert.equal(await evidence.isVerified(witness),true);
    assert.equal(await evidence.isVerified({...witness,manifestId:'0'.repeat(64)}),false);
    assert.equal(await createPostgresBackupRecoveryEvidence({...evidenceOptions,policyId:'6'.repeat(64)}).isVerified(witness),false);
    const stale=await evidence.begin(scope);
    assert.equal(await evidence.isVerified(witness),false);
    const fresh=await evidence.begin(scope);
    await assert.rejects(evidence.finish({...witness,drillId:stale.drillId,results:checks}),/superseded/);
    const failure=await evidence.finish({...witness,drillId:fresh.drillId,results:checks.map(c=>({...c,passed:false}))});
    assert.equal(failure.status,'failed');
    assert.equal(await evidence.isVerified(witness),false);
    const repeated=await evidence.begin(scope);
    await evidence.finish({...witness,drillId:repeated.drillId,results:checks});
    assert.equal(await evidence.isVerified(witness),true);
    await pool.query("UPDATE shared_backup_recovery_drills SET started_at=now()-interval '8 days' WHERE drill_id=$1",[repeated.drillId]);
    assert.equal(await evidence.isVerified(witness),false);
    await pool.query("UPDATE shared_backup_recovery_drills SET started_at=finished_at WHERE drill_id=$1",[repeated.drillId]);
    assert.equal(await evidence.isVerified(witness),true);
    // A surviving ledger blocks even an otherwise valid passport or evidence.
    await pool.query('INSERT INTO shared_backup_retention(application_id,environment,backup_id,manifest_id,targets) VALUES($1,$2,$3,$4,$5)',
      [base.applicationId,base.environment,scope.backupId,saved.pin.reference.objectId,JSON.stringify(saved.targets)]);
    await assert.rejects(restore({...scope,passportBytes}),/retiring or retired/);
    assert.equal(await evidence.isVerified(witness),false);
    await assert.rejects(evidence.begin(scope),/retiring or retired/);
    await pool.query('DELETE FROM shared_backup_retention WHERE application_id=$1',[base.applicationId]);
    for(const profile of profiles){
      for(const changes of [{maxBytes:1},{database:'missing_dump_database'}]){
        const source = createDatabaseDumpSource({...profile,...changes});
        await assert.rejects(async()=>{for await(const part of source.open(profile)) void part;},/incomplete/);
      }
    }
    await chmod(pgfile,0o644);
    await pool.query('UPDATE shared_backup_capture_schedules SET next_run_at=clock_timestamp() WHERE application_id=$1',[base.applicationId]);
    const failed = await run(profiles.map(createDatabaseDumpSource));
    assert.equal(failed.status,'retry');
    const interrupted = {...base,backupId:failed.backupId};
    assert.equal((await catalog.read(interrupted)).state,'reserved');
    assert.equal(await deliveryJobs.read(interrupted),null);
  } finally {
    await rm(dir,{recursive:true,force:true});
    try {
      for(const t of ['shared_backup_recovery_drills','shared_backup_retention','shared_backup_capture_schedules','shared_backup_delivery_jobs','shared_backup_retry_spool','shared_backup_catalog'])
        await pool.query('DELETE FROM '+t+' WHERE application_id=$1',[base.applicationId]);
    } finally { await pool.end(); }
  }
});
