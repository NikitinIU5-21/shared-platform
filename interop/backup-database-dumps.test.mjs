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
import {mkdtemp,writeFile,rm,chmod} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createDatabaseDumpSource} from '../packages/backup-core/database-dump-source.js';

test('scheduled encrypted dumps restore into separate disposable databases',async()=>{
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
    const run = sources=>createBackupCaptureScheduleRunner({schedules,catalog,deliveryJobs,capture,authorize,
      resolveProfile:()=>({profileId,sources,targets:['disk']})})(base);
    assert.ok(await schedules.configure({...base,profileId,expectedRevision:0,enabled:true,intervalSeconds:300}));
    const result = await run(profiles.map(createDatabaseDumpSource));
    assert.equal(result.status,'queued');
    const scope = {...base,backupId:result.backupId};
    assert.equal((await catalog.read(scope)).state,'pinned');
    for (const {kind,streamId} of profiles) {
      const {rows} = await pool.query('SELECT ciphertext FROM shared_backup_retry_spool WHERE application_id=$1 AND backup_id=$2 AND stream_id=$3 ORDER BY chunk_index',[base.applicationId,result.backupId,streamId]);
      assert.ok(rows.length);
      const dump = Buffer.concat(rows.map(({ciphertext},index)=>chunkCodec.decrypt({...scope,streamId,index,bytes:ciphertext})));
      if (kind==='mysql') sql(kind,dest,dump);
      else execFileSync('pg_restore',[...pgArgs,'--exit-on-error','--no-owner','--no-privileges','-d',dest],{env:pgEnv,input:dump});
      assert.equal(sql(kind,dest,'SELECT label FROM sample WHERE id=7;'),kind+'-fixture');
    }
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
      for(const t of ['shared_backup_capture_schedules','shared_backup_delivery_jobs','shared_backup_retry_spool','shared_backup_catalog'])
        await pool.query('DELETE FROM '+t+' WHERE application_id=$1',[base.applicationId]);
    } finally { await pool.end(); }
  }
});
