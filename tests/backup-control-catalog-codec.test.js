import test from 'node:test';
import assert from 'node:assert/strict';
import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {createBackupControlSnapshotCodec} from '../packages/backup-core/control-catalog-codec.js';

const key=Buffer.alloc(32,19),contexts=[];
const cipher={
 encrypt({applicationId,environment,snapshotId,generation,purpose,bytes}){
  contexts.push({applicationId,environment,snapshotId,generation,purpose});
  const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key,iv);
  c.setAAD(Buffer.from(JSON.stringify([applicationId,environment,snapshotId,generation,purpose])));
  const body=Buffer.concat([c.update(bytes),c.final()]);
  return Buffer.concat([Buffer.from('BCC1'),iv,c.getAuthTag(),body]);
 },
 decrypt({applicationId,environment,snapshotId,generation,purpose,bytes}){
  const d=createDecipheriv('aes-256-gcm',key,bytes.subarray(4,16));
  d.setAAD(Buffer.from(JSON.stringify([applicationId,environment,snapshotId,generation,purpose])));
  d.setAuthTag(bytes.subarray(16,32));
  return Buffer.concat([d.update(bytes.subarray(32)),d.final()]);
 }
};
const codec=createBackupControlSnapshotCodec({cipher});
const backupId='a'.repeat(64),manifestId='b'.repeat(64),snapshotId='c'.repeat(64);
const fixture=()=>({applicationId:'sportdiary',environment:'test',snapshotId,generation:1,previousDigest:null,createdAt:1766100000000,schemaVersion:38,
 catalog:[{backupId,state:'recorded',manifestId,targets:['offsite','local'],createdAt:1766090000000,updatedAt:1766091000000,pin:{reference:{objectId:manifestId,size:128,keyId:'backup-key-v1'},eligibleTargets:['offsite','local']},result:{chunkCount:1,totalBytes:64,results:[{target:'offsite',status:'verified'},{target:'local',status:'verified'}],completeTargets:['offsite','local'],allVerified:true}}],
 deliveryJobs:[{backupId,manifestId,state:'leased',attempts:2,totalAttempts:3,nextAttemptAt:1766100000000}],
 passportJobs:[{backupId,manifestId,passportDigest:'d'.repeat(64),targets:['local','offsite'],verifiedTargets:['local'],state:'pending',attempts:1,totalAttempts:1,nextAttemptAt:1766100000000}],
 schedule:{revision:2,profileId:'e'.repeat(64),enabled:true,intervalSeconds:3600,nextRunAt:1766100000000},
 retention:[{backupId,manifestId,targets:['local'],startedAt:1766100000000,finishedAt:null}],
 drills:[{backupId,drillId:'f'.repeat(64),manifestId,policyId:'1'.repeat(64),requiredChecks:['isolated-import','application-smoke'],state:'passed',startedAt:1766000000000,finishedAt:1766001000000}],
 holds:[{backupId,holdId:'2'.repeat(64),reasonCode:'legal-hold',createdAt:1766000000000,active:true}],
 audit:[{eventId:'3'.repeat(64),eventType:'snapshot-created',occurredAt:1766100000000,actorRef:'4'.repeat(64),subjectId:'5'.repeat(64)}]});
test('round-trips an authenticated, canonical control snapshot and strips live lease state',()=>{
 const sealed=codec.seal(fixture());
 assert.equal(sealed.snapshot.deliveryJobs[0].state,'pending');
 const opened=codec.open({applicationId:'sportdiary',environment:'test',snapshotId,generation:1,bytes:sealed.bytes,digest:sealed.digest});
 assert.equal(opened.catalog.length,1);assert.equal(opened.catalog[0].pin.reference.keyId,'backup-key-v1');assert.equal(opened.catalog[0].result.allVerified,true);assert.equal(opened.deliveryJobs[0].state,'pending');
 assert.equal(opened.schedule.enabled,true);assert.equal(opened.drills[0].state,'passed');
 assert.equal(opened.audit[0].subjectId,'5'.repeat(64));
 assert.equal(opened.restoreVerified,false);assert.equal(opened.eligibility,'unknown');
 assert.equal(contexts[0].purpose,'backup-control-catalog-v2');
});
test('canonical ordering produces identical plaintext for differently ordered input rows',()=>{
 const a=fixture(),b=fixture();b.catalog.reverse();b.audit.reverse();b.catalog[0].targets.reverse();b.catalog[0].pin.eligibleTargets.reverse();b.catalog[0].result.completeTargets.reverse();
 assert.deepEqual(codec.seal(a).snapshot,codec.seal(b).snapshot);
});
test('rejects broken relationships, duplicate IDs, unsafe metadata and malformed chain references',()=>{
 const f=fixture();
 assert.throws(()=>codec.seal({...f,catalog:[...f.catalog,...f.catalog]}),/snapshot/);
 assert.throws(()=>codec.seal({...f,deliveryJobs:[{...f.deliveryJobs[0],manifestId:'9'.repeat(64)}]}),/snapshot/);
 assert.throws(()=>codec.seal({...f,schedule:{...f.schedule,profileId:'not-a-hash'}}),/snapshot/);
 assert.throws(()=>codec.seal({...f,previousDigest:'not-a-hash'}),/snapshot/);
 assert.throws(()=>codec.seal({...f,holds:[{...f.holds[0],reasonCode:'bad\nreason'}]}),/snapshot/);
});
test('rejects ciphertext tampering and scope, snapshot or generation substitution',()=>{
 const sealed=codec.seal(fixture());
 const tampered=Buffer.from(sealed.bytes);tampered[tampered.length-1]^=1;
 assert.throws(()=>codec.open({applicationId:'sportdiary',environment:'test',snapshotId,generation:1,bytes:tampered,digest:sealed.digest}));
 assert.throws(()=>codec.open({applicationId:'other',environment:'test',snapshotId,generation:1,bytes:sealed.bytes,digest:sealed.digest}));
 assert.throws(()=>codec.open({applicationId:'sportdiary',environment:'prod',snapshotId,generation:1,bytes:sealed.bytes,digest:sealed.digest}));
 assert.throws(()=>codec.open({applicationId:'sportdiary',environment:'test',snapshotId:'5'.repeat(64),generation:1,bytes:sealed.bytes,digest:sealed.digest}));
 assert.throws(()=>codec.open({applicationId:'sportdiary',environment:'test',snapshotId,generation:2,bytes:sealed.bytes,digest:sealed.digest}));
});
test('rejects truncated, oversized and non-canonical payloads',()=>{
 const sealed=codec.seal(fixture());
 assert.throws(()=>codec.open({applicationId:'sportdiary',environment:'test',snapshotId,generation:1,bytes:Buffer.from('short'),digest:sealed.digest}));
 const f=fixture();f.catalog=Array(100001).fill(f.catalog[0]);
 assert.throws(()=>codec.seal(f),/snapshot/);
});

test('retains ordered passport roster, rejects non-prefix and inconsistent completion',()=>{
 const f=fixture(),job=f.passportJobs[0];
 f.passportJobs=[{...job,targets:['offsite','local'],verifiedTargets:['offsite']}];
 const sealed=codec.seal(f);
 assert.deepEqual(codec.open({...f,bytes:sealed.bytes,digest:sealed.digest}).passportJobs[0].targets,['offsite','local']);
 for(const patch of [{verifiedTargets:['local']},{state:'completed'},{verifiedTargets:['offsite','local']},{targets:[]}])
   assert.throws(()=>codec.seal({...f,passportJobs:[{...f.passportJobs[0],...patch}]}),/snapshot/);
});
test('rejects missing collections, unknown fields, invalid chain and identifiers',()=>{
 const f=fixture();
 for(const patch of [{holds:undefined},{generation:2},{previousDigest:'a'.repeat(64)},{snapshotId:snapshotId+'\n'},{catalog:[{...f.catalog[0],secret:'ignored'}]},{unexpected:true}])
   assert.throws(()=>codec.seal({...f,...patch}),/snapshot/);
});
