import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {createBackupControlSnapshotCodec} from '../packages/backup-core/control-catalog-codec.js';
import {createPostgresBackupControlExporter} from '../packages/backup-core/postgres-control-exporter.js';

const backupId='a'.repeat(64),manifestId='b'.repeat(64),passportDigest='c'.repeat(64);
const sealedBytes=Buffer.alloc(64,7),sealedDigest=createHash('sha256').update(sealedBytes).digest('hex');
const now=new Date('2026-12-18T12:00:00.000Z');
function fixture({deliveryState='leased',catalogState='recorded',overrides={},mutate=()=>{}}={}){
  const pin=catalogState==='reserved'?null:{reference:{objectId:manifestId,size:64,keyId:'backup-key-1'},eligibleTargets:['local','offsite'],bytes:'c2VhbGVk'};
  const result=catalogState==='recorded'?{reference:pin.reference,allVerified:true,completeTargets:['local','offsite']} : null;
  const rows={
    'shared_backup_catalog':[{backup_id:backupId,state:catalogState,targets:'["local","offsite"]',pin:pin===null?null:JSON.stringify(pin),result:result===null?null:JSON.stringify(result),created_at:now,updated_at:now}],
    'shared_backup_delivery_jobs':[{backup_id:backupId,manifest_id:manifestId,state:deliveryState,attempts:2,next_attempt_at:now}],
    'shared_backup_passport_jobs':[{backup_id:backupId,manifest_id:manifestId,passport_digest:passportDigest,targets:['local','offsite'],verified_targets:[],state:'leased',attempts:1,max_attempts:5,total_attempts:2,next_attempt_at:now}],
    'shared_backup_capture_schedules':[{revision:4,profile_id:'d'.repeat(64),enabled:true,interval_seconds:3600,next_run_at:now}],
    'shared_backup_retention':[],
    'shared_backup_recovery_drills':[]
  };
  for(const collection of Object.values(rows))for(const row of collection)Object.assign(row,{application_id:'sportdiary',environment:'test'});
  mutate(rows);
  const queries=[], releases=[];
  const db={
    async query(sql,args){
      queries.push({sql,args});
      if(overrides.testQueryFault) overrides.testQueryFault(sql);
      if(sql.startsWith('BEGIN')||sql==='COMMIT'||sql==='ROLLBACK')return {rows:[],rowCount:0};
      const table=Object.keys(rows).find(name=>sql.includes(name));
      if(!table)return {rows:[],rowCount:0};
      return {rows:rows[table]};
    },
    release(discard){releases.push(discard);}
  };
  const input={applicationId:'sportdiary',environment:'test',snapshotId:'e'.repeat(64),generation:1,previousDigest:null,createdAt:now.getTime(),actor:'operator'};
  const calls=[];
  const exporter=createPostgresBackupControlExporter({
    pool:{async connect(){return db;}},
    codec:{seal(snapshot){calls.push(snapshot);return {bytes:sealedBytes,digest:sealedDigest,size:sealedBytes.length};}},
    authorize:async()=>true,
    withMaintenanceBarrier:async(_scope,run)=>run({assertHeld:async()=>true}),
    schemaRegistry:{readVersion:async()=>38},
    targetRegistry:{readSnapshot:async()=>({revision:'test-v1',targets:['local','offsite']})},
    holdsReader:async()=>[],
    auditReader:async()=>[],
    maxRows:100, ...overrides
  });
  return {exporter,input,calls,queries,releases};
}
test('exports a complete scoped snapshot and strips active worker lease state',async()=>{
  const f=fixture();
  const result=await f.exporter.export(f.input);
  assert.equal(result.digest,sealedDigest);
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
    withMaintenanceBarrier:async(_scope,run)=>run({assertHeld:async()=>true}),
    schemaRegistry:{readVersion:async()=>37},
    targetRegistry:{readSnapshot:async()=>({revision:'test-v1',targets:['local','offsite']})},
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
    withMaintenanceBarrier:async(_scope,run)=>run({assertHeld:async()=>true}),
    schemaRegistry:{readVersion:async()=>38},targetRegistry:{readSnapshot:async()=>({revision:'test-v1',targets:['local','offsite']})},holdsReader:async()=>[],auditReader:async()=>[],maxRows:1
  });
  await assert.rejects(()=>f.exporter.export(f.input),/row limit reached/);
});
test('rejects targets absent from the trusted registry and registry changes during capture',async()=>{
 const denied=fixture({overrides:{targetRegistry:{readSnapshot:async()=>({revision:'v1',targets:['local']})}}});
 await assert.rejects(()=>denied.exporter.export(denied.input),/Untrusted catalog target/);
 assert.equal(denied.calls.length,0);
 let reads=0;
 const changed=fixture({overrides:{targetRegistry:{readSnapshot:async()=>({revision:++reads===1?'v1':'v2',targets:['local','offsite']})}}});
 await assert.rejects(()=>changed.exporter.export(changed.input),/registry changed/);
 assert.equal(changed.calls.length,0);
});
test('rejects SQL result payloads above the shared byte budget',async()=>{
 const f=fixture({overrides:{
  maxSqlBytes:1024,
  auditReader:async()=>[{application_id:'sportdiary',environment:'test',event_id:'2'.repeat(64),event_type:'hold-created',occurred_at:now,actor_ref:null,oversized:'x'.repeat(2048)}]
 }});
 await assert.rejects(()=>f.exporter.export(f.input),/SQL byte budget exceeded/);
 assert.equal(f.calls.length,0);
});
test('requires complete supplemental hold, audit and target registry readers',()=>{
  assert.throws(()=>createPostgresBackupControlExporter({}),/Invalid backup control SQL snapshot/);
});

test('accepts exact row cap; rejects cross-scope rows and invalid passport prefixes',async()=>{
 const exact=fixture({overrides:{maxRows:1}});
 await exact.exporter.export(exact.input);
 const wrongScope=fixture({mutate:r=>r.shared_backup_catalog[0].environment='another'});
 await assert.rejects(()=>wrongScope.exporter.export(wrongScope.input),/scope mismatch/);
 const wrongPrefix=fixture({mutate:r=>r.shared_backup_passport_jobs[0].verified_targets=['offsite']});
 await assert.rejects(()=>wrongPrefix.exporter.export(wrongPrefix.input),/verification prefix/);
});
test('fails closed on barrier loss and rolls back without sealing',async()=>{
 let checks=0;
 const f=fixture({overrides:{withMaintenanceBarrier:async(_scope,run)=>run({assertHeld:async()=>++checks<4})}});
 await assert.rejects(()=>f.exporter.export(f.input),/barrier lost/);
 assert.equal(f.calls.length,0);
 assert.ok(f.queries.some(q=>q.sql==='ROLLBACK'));
});
test('rejects missing or leaked supplemental rows, and authorization revoked before seal',async()=>{
 const leaked=fixture({overrides:{holdsReader:async()=>[{application_id:'other',environment:'test'}]}});
 await assert.rejects(()=>leaked.exporter.export(leaked.input),/scope mismatch/);
 const missing=fixture({overrides:{auditReader:async()=>{throw Error('missing audit source');}}});
 await assert.rejects(()=>missing.exporter.export(missing.input),/missing audit source/);
 let gates=0;
 const revoked=fixture({overrides:{authorize:async()=>++gates<3}});
 await assert.rejects(()=>revoked.exporter.export(revoked.input),/authorization denied/);
 for(const f of [leaked,missing,revoked])assert.equal(f.calls.length,0);
});
test('includes hold and audit records from the same scope without leaking source fields',async()=>{
 const scope={application_id:'sportdiary',environment:'test'};
 const f=fixture({overrides:{
  holdsReader:async()=>[{...scope,backup_id:backupId,hold_id:'1'.repeat(64),reason_code:'legal-hold',created_at:now,active:true}],
  auditReader:async()=>[{...scope,event_id:'2'.repeat(64),event_type:'hold-created',occurred_at:now,actor_ref:null,internal:'not exported'}]
 }});
 await f.exporter.export(f.input);
 assert.equal(f.calls[0].holds[0].active,true);
 assert.equal(f.calls[0].audit[0].eventType,'hold-created');
 assert.equal(Object.hasOwn(f.calls[0].audit[0],'internal'),false);
});

test('exporter output opens with the real authenticated snapshot codec',async()=>{
 const key=Buffer.alloc(32,23),aad=c=>Buffer.from(JSON.stringify([c.applicationId,c.environment,c.snapshotId,c.generation,c.purpose]));
 const codec=createBackupControlSnapshotCodec({cipher:{
  encrypt(c){const iv=randomBytes(12),enc=createCipheriv('aes-256-gcm',key,iv);enc.setAAD(aad(c));const body=Buffer.concat([enc.update(c.bytes),enc.final()]);return Buffer.concat([iv,enc.getAuthTag(),body]);},
  decrypt(c){const dec=createDecipheriv('aes-256-gcm',key,c.bytes.subarray(0,12));dec.setAAD(aad(c));dec.setAuthTag(c.bytes.subarray(12,28));return Buffer.concat([dec.update(c.bytes.subarray(28)),dec.final()]);}
 }});
 const f=fixture({overrides:{codec}});
 const sealed=await f.exporter.export(f.input);
 assert.equal(Object.hasOwn(sealed,'snapshot'),false);
 const opened=codec.open({...f.input,bytes:sealed.bytes,digest:sealed.digest});
 assert.equal(opened.catalog[0].backupId,backupId);
 assert.equal(opened.restoreVerified,false);
});


test('SQL read failure rolls back and releases the client without sealing',async()=>{
 const f=fixture({overrides:{testQueryFault(sql){if(sql.includes('shared_backup_delivery_jobs'))throw Error('synthetic read failure');}}});
 await assert.rejects(()=>f.exporter.export(f.input),/synthetic read failure/);
 assert.equal(f.calls.length,0);
 assert.equal(f.queries.at(-1).sql,'ROLLBACK');
 assert.deepEqual(f.releases,[false]);
});
test('failed commit never returns ciphertext and rolls back',async()=>{
 const f=fixture({overrides:{testQueryFault(sql){if(sql==='COMMIT')throw Error('synthetic commit failure');}}});
 await assert.rejects(()=>f.exporter.export(f.input),/synthetic commit failure/);
 assert.equal(f.queries.at(-1).sql,'ROLLBACK');
 assert.deepEqual(f.releases,[false]);
});
test('failed rollback discards the connection',async()=>{
 const f=fixture({overrides:{testQueryFault(sql){if(sql==='ROLLBACK'||sql.includes('shared_backup_delivery_jobs'))throw Error('synthetic connection failure');}}});
 await assert.rejects(()=>f.exporter.export(f.input),/synthetic connection failure/);
 assert.equal(f.calls.length,0);
 assert.deepEqual(f.releases,[true]);
});
