import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomBytes,createCipheriv,createDecipheriv} from 'node:crypto';
import pg from 'pg';
import {createBackupControlSnapshotCodec} from '../packages/backup-core/control-catalog-codec.js';
import {createPostgresBackupControlExporter} from '../packages/backup-core/postgres-control-exporter.js';
import {createPostgresControlMaintenanceBarrier,readPostgresControlAudit,readPostgresPreservationHolds} from '../packages/backup-core/postgres-control-adapters.js';

test('PostgreSQL control exporter captures a complete encrypted snapshot under a live write fence', async () => {
  if (!process.env.TEST_PG_URL) throw Error('TEST_PG_URL required');
  const pool = new pg.Pool({connectionString: process.env.TEST_PG_URL, max: 8});
  const scope = {applicationId:'control-'+randomBytes(8).toString('hex'), environment:'synthetic'};
  const backupId = randomBytes(32).toString('hex');
  const manifestId = randomBytes(32).toString('hex');
  const now = new Date('2026-12-19T00:00:00.000Z');
  const ids = {snapshotId:randomBytes(32).toString('hex'),generation:1,previousDigest:null,createdAt:now.getTime(),actor:'synthetic-test'};
  const key = Buffer.alloc(32, 31);
  const aad = c => Buffer.from(JSON.stringify([c.applicationId,c.environment,c.snapshotId,c.generation,c.purpose]));
  const codec = createBackupControlSnapshotCodec({cipher:{
    encrypt(c) {
      const iv=randomBytes(12), enc=createCipheriv('aes-256-gcm',key,iv);
      enc.setAAD(aad(c));
      const body=Buffer.concat([enc.update(c.bytes),enc.final()]);
      return Buffer.concat([iv,enc.getAuthTag(),body]);
    },
    decrypt(c) {
      const dec=createDecipheriv('aes-256-gcm',key,c.bytes.subarray(0,12));
      dec.setAAD(aad(c)); dec.setAuthTag(c.bytes.subarray(12,28));
      return Buffer.concat([dec.update(c.bytes.subarray(28)),dec.final()]);
    }
  }});
  const withBarrier=createPostgresControlMaintenanceBarrier({pool});
  const cleanup = async () => {
    for (const table of ['shared_backup_control_audit','shared_backup_preservation_holds','shared_backup_recovery_drills','shared_backup_retention','shared_backup_capture_schedules','shared_backup_passport_jobs','shared_backup_delivery_jobs','shared_backup_alerts','shared_backup_health','shared_backup_completion_checkpoints','shared_backup_retry_spool','shared_backup_catalog']) {
      await pool.query('DELETE FROM '+table+' WHERE application_id=$1 AND environment=$2',[scope.applicationId,scope.environment]).catch(()=>{});
    }
  };
  try {
    for (const file of ['029_backup_catalog.sql','031_backup_retry_spool.sql','032_backup_delivery_jobs.sql','033_backup_capture_schedules.sql','034_backup_retention.sql','035_backup_health.sql','036_backup_recovery_drills.sql','037_backup_passport_jobs.sql','038_backup_completion_checkpoints.sql','039_backup_control_sources.sql']) {
      const sql=await readFile(new URL('../database/postgresql/'+file,import.meta.url),'utf8');
      await pool.query(sql.replaceAll('CREATE TABLE','CREATE TABLE IF NOT EXISTS').replaceAll('CREATE INDEX','CREATE INDEX IF NOT EXISTS'));
    }
    const pin={reference:{objectId:manifestId,size:64,keyId:'synthetic-backup-key'},eligibleTargets:['local','offsite'],bytes:'c3ludGhldGlj'};
    const result={reference:pin.reference,allVerified:true,completeTargets:['local','offsite']};
    await pool.query('INSERT INTO shared_backup_catalog(application_id,environment,backup_id,state,targets,pin,result,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$8)',
      [scope.applicationId,scope.environment,backupId,'recorded',JSON.stringify(['local','offsite']),JSON.stringify(pin),JSON.stringify(result),now]);
    await pool.query('INSERT INTO shared_backup_delivery_jobs(application_id,environment,backup_id,manifest_id,state,attempts,next_attempt_at) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [scope.applicationId,scope.environment,backupId,manifestId,'pending',2,now]);
    await pool.query('INSERT INTO shared_backup_passport_jobs(application_id,environment,backup_id,manifest_id,passport_digest,passport_bytes,targets,verified_targets,state,attempts,max_attempts,total_attempts,next_attempt_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)',
      [scope.applicationId,scope.environment,backupId,manifestId,'c'.repeat(64),Buffer.alloc(40,5),['local','offsite'],['local'],'pending',1,5,2,now]);
    await pool.query('INSERT INTO shared_backup_capture_schedules(application_id,environment,revision,profile_id,enabled,interval_seconds,next_run_at) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [scope.applicationId,scope.environment,3,'d'.repeat(64),true,3600,now]);
    await pool.query('INSERT INTO shared_backup_retention(application_id,environment,backup_id,manifest_id,targets,started_at) VALUES($1,$2,$3,$4,$5,$6)',
      [scope.applicationId,scope.environment,backupId,manifestId,JSON.stringify(['local']),now]);
    await pool.query('INSERT INTO shared_backup_recovery_drills(application_id,environment,backup_id,drill_id,manifest_id,policy_id,required_checks,state,results,started_at,finished_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10)',
      [scope.applicationId,scope.environment,backupId,'e'.repeat(64),manifestId,'f'.repeat(64),JSON.stringify(['isolated-import']), 'passed', JSON.stringify([{checkId:'isolated-import',passed:true}]),now]);
    await pool.query('INSERT INTO shared_backup_preservation_holds(application_id,environment,backup_id,hold_id,reason_code,created_at,active) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [scope.applicationId,scope.environment,backupId,'1'.repeat(64),'legal-hold',now,true]);
    await pool.query('INSERT INTO shared_backup_control_audit(application_id,environment,event_id,event_type,occurred_at,actor_ref) VALUES($1,$2,$3,$4,$5,$6)',
      [scope.applicationId,scope.environment,'2'.repeat(64),'hold-created',now,'3'.repeat(64)]);

    const exporter=createPostgresBackupControlExporter({
      pool,codec,authorize:async s=>s.applicationId===scope.applicationId&&s.environment===scope.environment,
      withMaintenanceBarrier:withBarrier,schemaRegistry:{readVersion:async()=>39},
      targetRegistry:{readSnapshot:async()=>({revision:'synthetic-v1',targets:['local','offsite']})},
      holdsReader:readPostgresPreservationHolds,auditReader:readPostgresControlAudit
    });
    const sealed=await exporter.export({...scope,...ids});
    const opened=codec.open({...scope,...ids,bytes:sealed.bytes,digest:sealed.digest});
    assert.equal(opened.catalog[0].manifestId,manifestId);
    assert.equal(opened.deliveryJobs[0].attempts,2);
    assert.deepEqual(opened.passportJobs[0].targets,['local','offsite']);
    assert.deepEqual(opened.passportJobs[0].verifiedTargets,['local']);
    assert.equal(opened.schedule.enabled,true);
    assert.equal(opened.retention.length,1);
    assert.equal(opened.drills[0].state,'passed');
    assert.equal(opened.holds[0].active,true);
    assert.equal(opened.audit[0].eventType,'hold-created');
    assert.equal(opened.restoreVerified,false);
    assert.equal(opened.eligibility,'unknown');
    assert.equal(Object.hasOwn(sealed,'snapshot'),false);

    // Fault injection is limited to clients created by this disposable test.
    // Ending the export connection during a reader must reject the export.
    let sealCalls=0;
    const faultExporter=createPostgresBackupControlExporter({
      pool,codec:{seal(snapshot){sealCalls++;return codec.seal(snapshot);}},
      authorize:async()=>true,withMaintenanceBarrier:withBarrier,
      schemaRegistry:{readVersion:async()=>39},
      targetRegistry:{readSnapshot:async()=>({revision:'synthetic-v1',targets:['local','offsite']})},
      holdsReader:async(db)=>{
        await db.end();
        return [];
      },auditReader:readPostgresControlAudit
    });
    await assert.rejects(()=>faultExporter.export({...scope,...ids}));
    assert.equal(sealCalls,0);
    // A subsequent writer must not be blocked by a leaked maintenance fence.
    const probe=await pool.connect();
    try {
      await probe.query("SET lock_timeout='500ms'");
      await probe.query('UPDATE shared_backup_catalog SET updated_at=updated_at WHERE application_id=$1 AND environment=$2 AND backup_id=$3',[scope.applicationId,scope.environment,backupId]);
    } finally { probe.release(true); }

    // Independently remove the real transaction-level fence while keeping
    // the export connection alive. Only the test-owned barrier is affected.
    let barrierClient;
    const trackedBarrier=createPostgresControlMaintenanceBarrier({pool:{
      async connect(){barrierClient=await pool.connect();return barrierClient;}
    }});
    let lostFenceSeals=0;
    const lostFenceExporter=createPostgresBackupControlExporter({
      pool,codec:{seal(snapshot){lostFenceSeals++;return codec.seal(snapshot);}},
      authorize:async()=>true,withMaintenanceBarrier:trackedBarrier,
      schemaRegistry:{readVersion:async()=>39},
      targetRegistry:{readSnapshot:async()=>({revision:'synthetic-v1',targets:['local','offsite']})},
      holdsReader:async(db,request)=>{
        const rows=await readPostgresPreservationHolds(db,request);
        await barrierClient.query('ROLLBACK');
        return rows;
      },auditReader:readPostgresControlAudit
    });
    await assert.rejects(()=>lostFenceExporter.export({...scope,...ids}),/Maintenance barrier lost/);
    assert.equal(lostFenceSeals,0);
    // Verify that the pool and fence can be reused after the rejected export.
    await withBarrier(scope,async fence=>assert.equal(await fence.assertHeld(),true));

    // SHARE locks must prevent a concurrent writer until the barrier callback exits.
    await withBarrier(scope,async fence=>{
      assert.equal(await fence.assertHeld(),true);
      const writer=await pool.connect();
      try {
        await writer.query("SET lock_timeout='150ms'");
        await assert.rejects(
          writer.query('UPDATE shared_backup_catalog SET updated_at=clock_timestamp() WHERE application_id=$1 AND environment=$2 AND backup_id=$3',[scope.applicationId,scope.environment,backupId]),
          /lock timeout/i
        );
      } finally { writer.release(); }
      assert.equal(await fence.assertHeld(),true);
    });
  } finally {
    await cleanup();
    await pool.end();
    key.fill(0);
  }
});
