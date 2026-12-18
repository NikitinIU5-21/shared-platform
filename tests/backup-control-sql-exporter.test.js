import test from 'node:test';
import assert from 'node:assert/strict';
import {createPostgresBackupControlExporter} from '../packages/backup-core/postgres-control-exporter.js';

const backupId='a'.repeat(64),manifestId='b'.repeat(64),passportDigest='c'.repeat(64);
const now=new Date('2026-12-18T12:00:00.000Z');
function fixture({deliveryState='leased',catalogState='recorded'}={}){
  const pin=catalogState==='reserved'?null:{reference:{objectId:manifestId,size:64,keyId:'backup-key-1'},eligibleTargets:['local','offsite'],bytes:'c2VhbGVk'};
  const result=catalogState==='recorded'?{reference:pin.reference,allVerified:true,completeTargets:['local','offsite']} : null;
  const rows={
    'shared_backup_catalog':[{backup_id:backupId,state:catalogState,targets:'["local","offsite"]',pin:pin===null?null:JSON.stringify(pin),result:result===null?null:JSON.stringify(result),created_at:now,updated_at:now}],
    'shared_backup_delivery_jobs':[{backup_id:backupId,manifest_id:manifestId,state:deliveryState,attempts:2,next_attempt_at:now}],
    'shared_backup_passport_jobs':[{backup_id:backupId,manifest_id:manifestId,passport_digest:passportDigest,targets:['local','offsite'],verified_targets:[],state:'leased',attempts:1,total_attempts:2,next_attempt_at:now}],
    'shared_backup_capture_schedules':[{revision:4,profile_id:'d'.repeat(64),enabled:true,interval_seconds:3600,next_run_at:now}],
    'shared_backup_retention':[],
    'shared_backup_recovery_drills':[]
  };
  const queries=[];
  const db={
    async query(sql,args){
      queries.push({sql,args});
      if(sql.startsWith('BEGIN')||sql==='COMMIT'||sql==='ROLLBACK')return {rows:[],rowCount:0};
      const table=Object.keys(rows).find(name=>sql.includes(name));
      if(!table)return {rows:[],rowCount:0};
      return {rows:rows[table]};
    },
    release(){}
  };
  const input={applicationId:'sportdiary',environment:'test',snapshotId:'e'.repeat(64),generation:1,previousDigest:null,createdAt:now.getTime(),actor:'operator'};
  const calls=[];
  const exporter=createPostgresBackupControlExporter({
    pool:{async connect(){return db;}},
    codec:{seal(snapshot){calls.push(snapshot);return {bytes:Buffer.from('encrypted-control-snapshot'),digest:'f'.repeat(64),size:26};}},
    authorize:async()=>true,
    withMaintenanceBarrier:async(_scope,run)=>run({held:true}),
    schemaRegistry:{readVersion:async()=>38},
    holdsReader:async()=>[],
    auditReader:async()=>[],
    maxRows:100
  });
  return {exporter,input,calls,queries};
}
test('exports a complete scoped snapshot and strips active worker lease state',async()=>{
  const f=fixture();
  const result=await f.exporter.export(f.input);
  assert.equal(result.digest,'f'.repeat(64));
  assert.equal(f.calls.length,1);
  assert.equal(f.calls[0].schemaVersion,38);
  assert.equal(f.calls[0].catalog[0].manifestId,manifestId);
  assert.equal(f.calls[0].deliveryJobs[0].state,'pending');
  assert.equal(f.calls[0].passportJobs[0].state,'pending');
  assert.deepEqual(f.calls[0].passportJobs[0].verifiedTargets,[]);
  assert.equal(f.calls[0].schedule.enabled,true);
  assert.ok(f.queries.some(q=>q.sql.startsWith('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')));
  assert.ok(f.queries.every(q=>q.args?.[0]==='sportdiary'&&q.args?.[1]==='test'||q.sql==='BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'||q.sql==='COMMIT'||q.sql==='ROLLBACK'));
});
test('rejects child rows without a complete parent catalog record',async()=>{
  const f=fixture({catalogState:'reserved'});
  await assert.rejects(()=>f.exporter.export(f.input),/missing\/incomplete backup/);
  assert.equal(f.calls.length,0);
});
test('rejects unsupported schema before sealing',async()=>{
  const f=fixture();
  f.exporter=createPostgresBackupControlExporter({
    pool:{async connect(){return {async query(){return {rows:[]};},release(){}};}},
    codec:{seal(){throw Error('must not seal');}},
    authorize:async()=>true,
    withMaintenanceBarrier:async(_scope,run)=>run({held:true}),
    schemaRegistry:{readVersion:async()=>37},
    holdsReader:async()=>[],auditReader:async()=>[]
  });
  await assert.rejects(()=>f.exporter.export(f.input),/Unsupported.*schema/);
});
test('rejects row-limit saturation rather than emitting a truncated snapshot',async()=>{
  const f=fixture();
  f.exporter=createPostgresBackupControlExporter({
    pool:{async connect(){return {async query(sql){if(sql.startsWith('BEGIN')||sql==='ROLLBACK')return {rows:[]};if(sql.includes('shared_backup_catalog'))return {rows:[{},{}]};return {rows:[]};},release(){}};}},
    codec:{seal(){throw Error('must not seal');}},
    authorize:async()=>true,
    withMaintenanceBarrier:async(_scope,run)=>run({held:true}),
    schemaRegistry:{readVersion:async()=>38},holdsReader:async()=>[],auditReader:async()=>[],maxRows:1
  });
  await assert.rejects(()=>f.exporter.export(f.input),/row limit reached/);
});
test('requires complete supplemental hold and audit readers',()=>{
  assert.throws(()=>createPostgresBackupControlExporter({}),/Invalid backup control SQL snapshot/);
});
