import test from 'node:test';
import assert from 'node:assert/strict';
import {createBackupControlReconstructionPlanner} from '../packages/backup-core/control-reconstruction.js';

const h=n=>String(n).repeat(64).slice(0,64);
const snapshot={
 applicationId:'sportdiary',environment:'test',snapshotId:h(1),generation:1,previousDigest:null,schemaVersion:40,
 catalog:[
  {backupId:h(2),state:'recorded',manifestId:h(3),pin:{reference:{objectId:h(3),size:128,keyId:'backup-key'},eligibleTargets:['local']},result:{allVerified:true},targets:['local']},
  {backupId:h(4),state:'pinned',manifestId:h(5),pin:{reference:{objectId:h(5),size:128,keyId:'backup-key'},eligibleTargets:['local']},result:null,targets:['local']}
 ],
 deliveryJobs:[{backupId:h(2)}],passportJobs:[{backupId:h(2)}],schedule:{revision:1,profileId:h(6),enabled:true,intervalSeconds:3600,nextRunAt:1766100000000},
 retention:[{backupId:h(2),startedAt:1766100000000,finishedAt:null}],
 drills:[{backupId:h(2),drillId:h(7),state:'passed'}],
 holds:[{backupId:h(2),holdId:h(8),reasonCode:'legal-hold',createdAt:1766000000000,active:true},{backupId:h(4),holdId:h(12),reasonCode:'legal-hold',createdAt:1766000000000,active:true}],
 audit:[{eventId:h(9),eventType:'hold-created',occurredAt:1766000000000,actorRef:h(10),subjectId:h(8)},{eventId:h(13),eventType:'hold-created',occurredAt:1766000000000,actorRef:h(10),subjectId:h(12)}]
};
function setup(patch={}){
 const opened={...snapshot,...patch};
 const codec={open:()=>opened};
 return createBackupControlReconstructionPlanner({codec,authorize:async()=>true,verifyLineage:async()=>true});
}
const input={applicationId:'sportdiary',environment:'test',snapshotId:h(1),generation:1,digest:h(11),bytes:Buffer.from('ciphertext'),currentSchemaVersion:40,actor:'operator'};
test('plans only complete recorded catalog rows and never activates schedules or workers',async()=>{
 const plan=await setup().plan(input);
 assert.equal(plan.status,'planned');assert.equal(plan.executionSupported,false);assert.equal(plan.requiresManualApproval,true);
 assert.equal(plan.restore.catalog.length,1);assert.equal(plan.quarantine.catalog.length,1);assert.equal(plan.restore.holds.length,1);assert.equal(plan.quarantine.holds.length,1);
 assert.equal(plan.restore.schedule.enabled,false);assert.equal(plan.restore.schedule.nextRunAt,null);
 assert.equal(plan.quarantine.deliveryJobs.length,1);assert.equal(plan.quarantine.passportJobs.length,1);
 assert.equal(plan.quarantine.retention.length,1);
 assert.equal(plan.safety.deliveryEnabled,false);assert.equal(plan.safety.retentionEnabled,false);
 assert.equal(plan.restore.drills[0].restoreVerified,false);
});
test('requires a matching immutable audit event for every hold transition',async()=>{
 await assert.rejects(()=>setup({audit:[]}).plan(input),/creation audit/);
 const released={...snapshot.holds[0],active:false};
 await assert.rejects(()=>setup({holds:[released]}).plan(input),/release audit/);
});
test('rejects contradictory, duplicate or out-of-order hold audit transitions',async()=>{
 const release={eventId:h(14),eventType:'hold-released',occurredAt:1766001000000,actorRef:h(10),subjectId:h(8)};
 await assert.rejects(()=>setup({audit:[...snapshot.audit,release]}).plan(input),/conflicts with a release/);
 await assert.rejects(()=>setup({audit:[...snapshot.audit,release,{...release,eventId:h(15)}]}).plan(input),/duplicate immutable release/);
 const earlier={...release,occurredAt:1765999999999};
 await assert.rejects(()=>setup({holds:[{...snapshot.holds[0],active:false}],audit:[...snapshot.audit,earlier]}).plan(input),/valid immutable release/);
});
test('fails closed on missing authorization or unverified chain lineage',async()=>{
 const denied=createBackupControlReconstructionPlanner({codec:{open:()=>snapshot},authorize:async()=>false,verifyLineage:async()=>true});
 await assert.rejects(()=>denied.plan(input),/denied/);
 const badLineage=createBackupControlReconstructionPlanner({codec:{open:()=>snapshot},authorize:async()=>true,verifyLineage:async()=>false});
 await assert.rejects(()=>badLineage.plan(input),/lineage/);
});
test('rejects snapshots from a newer schema than the target',async()=>{
 await assert.rejects(()=>setup().plan({...input,currentSchemaVersion:39}),/newer than the target/);
});
