import {createHash} from 'node:crypto';

export const BACKUP_CONTROL_FORMAT_VERSION=2;
export const MAX_BACKUP_CONTROL_SNAPSHOT_BYTES=8*1024*1024;
const HEX=/^[a-f0-9]{64}$/;
const id=(v,max)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
const hex=v=>typeof v==='string'&&v.length===64&&HEX.test(v);
const integer=(v,min=0,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const check=v=>{if(!v)throw Error('Invalid backup control snapshot');};
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const targets=(v,{ordered=false,allowEmpty=false}={})=>{
  check(Array.isArray(v)&&v.length<=32&&(allowEmpty||v.length>0));
  const out=[...v];
  check(out.every(x=>typeof x==='string'&&!/[^a-z0-9_-]/.test(x)&&/^[a-z][a-z0-9_-]{0,63}$/.test(x))&&new Set(out).size===out.length);
  return ordered?out:out.sort();
};
const unique=(rows,key)=>{const seen=new Set();for(const row of rows){const value=key(row);check(!seen.has(value));seen.add(value);}};
const sort=(rows,key)=>rows.sort((a,b)=>key(a)<key(b)?-1:key(a)>key(b)?1:0);
const fields=(v,allowed)=>check(v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>allowed.includes(k)));
function normalize(input){
  check(input&&typeof input==='object'&&!Array.isArray(input));
  fields(input,['formatVersion','schemaVersion','applicationId','environment','snapshotId','generation','previousDigest','createdAt','catalog','deliveryJobs','passportJobs','schedule','retention','drills','holds','audit']);
  check(input.formatVersion===undefined||input.formatVersion===BACKUP_CONTROL_FORMAT_VERSION);
  check(id(input.applicationId,256)&&id(input.environment,128)&&hex(input.snapshotId));
  check(integer(input.generation,1,Number.MAX_SAFE_INTEGER));
  check(input.generation===1?input.previousDigest===null:hex(input.previousDigest));
  check(integer(input.createdAt,1));
  check(integer(input.schemaVersion,1,65535));
  const collections=['catalog','deliveryJobs','passportJobs','retention','drills','holds','audit'];
  for(const name of collections)check(Array.isArray(input[name])&&input[name].length<=100000);
  check(Object.hasOwn(input,'schedule'));
  const catalog=(input.catalog??[]).map(r=>{
    fields(r,['backupId', 'state', 'manifestId', 'pin', 'result', 'targets', 'createdAt', 'updatedAt']);
    check(hex(r?.backupId)&&['reserved','pinned','recorded'].includes(r.state));
    check(r.manifestId===null||hex(r.manifestId));
    check(integer(r.createdAt,1)&&integer(r.updatedAt,r.createdAt));
    const catalogTargets=targets(r.targets);let pin=null,result=null;
    if(r.state==='reserved')check(r.manifestId===null&&r.pin===null&&r.result===null);
    else {
      fields(r.pin,['reference','eligibleTargets']);fields(r.pin.reference,['objectId','size','keyId']);
      check(hex(r.pin.reference.objectId)&&r.pin.reference.objectId===r.manifestId&&integer(r.pin.reference.size,35)&&id(r.pin.reference.keyId,128));
      const eligibleTargets=targets(r.pin.eligibleTargets);
      check(eligibleTargets.length===catalogTargets.length&&catalogTargets.every(t=>eligibleTargets.includes(t)));
      pin={reference:{objectId:r.pin.reference.objectId,size:r.pin.reference.size,keyId:r.pin.reference.keyId},eligibleTargets};
      if(r.state==='pinned')check(r.result===null);
      if(r.state==='recorded'){
        fields(r.result,['chunkCount','totalBytes','results','completeTargets','allVerified']);
        check(integer(r.result.chunkCount)&&integer(r.result.totalBytes)&&r.result.allVerified===true);
        check(Array.isArray(r.result.results)&&r.result.results.length===catalogTargets.length);
        const resultByTarget=new Map(r.result.results.map(item=>{fields(item,['target','status']);check(typeof item.target==='string'&&item.status==='verified');return [item.target,item.status];}));
        check(resultByTarget.size===catalogTargets.length&&catalogTargets.every(t=>resultByTarget.get(t)==='verified'));
        const results=catalogTargets.map(target=>({target,status:'verified'}));
        const completeTargets=targets(r.result.completeTargets);
        check(completeTargets.length===catalogTargets.length&&catalogTargets.every(t=>completeTargets.includes(t)));
        result={chunkCount:r.result.chunkCount,totalBytes:r.result.totalBytes,results,completeTargets,allVerified:true};
      }else check(r.result===null);
    }
    return {backupId:r.backupId,state:r.state,manifestId:r.manifestId,pin,result,targets:catalogTargets,createdAt:r.createdAt,updatedAt:r.updatedAt};
  });
  const deliveryJobs=(input.deliveryJobs??[]).map(r=>{
    fields(r,['backupId', 'manifestId', 'state', 'attempts', 'totalAttempts', 'nextAttemptAt']);
    check(hex(r?.backupId)&&hex(r.manifestId)&&['pending','leased','completed','blocked'].includes(r.state));
    check(integer(r.attempts)&&integer(r.totalAttempts??r.attempts,r.attempts)&&integer(r.nextAttemptAt,1));
    return {backupId:r.backupId,manifestId:r.manifestId,state:r.state==='leased'?'pending':r.state,attempts:r.attempts,totalAttempts:r.totalAttempts??r.attempts,nextAttemptAt:r.nextAttemptAt};
  });
  const passportJobs=(input.passportJobs??[]).map(r=>{
    fields(r,['backupId', 'manifestId', 'passportDigest', 'targets', 'verifiedTargets', 'state', 'attempts', 'totalAttempts', 'nextAttemptAt']);
    check(hex(r?.backupId)&&hex(r.manifestId)&&hex(r.passportDigest));
    check(['pending','leased','completed','blocked'].includes(r.state));
    check(integer(r.attempts)&&integer(r.totalAttempts??r.attempts,r.attempts)&&integer(r.nextAttemptAt,1));
    const replicaTargets=targets(r.targets,{ordered:true}),verifiedTargets=targets(r.verifiedTargets,{ordered:true,allowEmpty:true});
    check(verifiedTargets.every((t,i)=>t===replicaTargets[i])&&(r.state==='completed')===(verifiedTargets.length===replicaTargets.length));
    return {backupId:r.backupId,manifestId:r.manifestId,passportDigest:r.passportDigest,targets:replicaTargets,verifiedTargets,state:r.state==='leased'?'pending':r.state,attempts:r.attempts,totalAttempts:r.totalAttempts??r.attempts,nextAttemptAt:r.nextAttemptAt};
  });
  const schedule=input.schedule??null;
  let normalizedSchedule=null;
  if(schedule!==null){
    fields(schedule,['revision','profileId','enabled','intervalSeconds','nextRunAt']);
    check(integer(schedule.revision,1)&&hex(schedule.profileId)&&typeof schedule.enabled==='boolean');
    check(integer(schedule.intervalSeconds,300,2592000)&&integer(schedule.nextRunAt,1));
    normalizedSchedule={revision:schedule.revision,profileId:schedule.profileId,enabled:schedule.enabled,intervalSeconds:schedule.intervalSeconds,nextRunAt:schedule.nextRunAt};
  }
  const retention=(input.retention??[]).map(r=>{
    fields(r,['backupId', 'manifestId', 'targets', 'startedAt', 'finishedAt']);
    check(hex(r?.backupId)&&hex(r.manifestId)&&integer(r.startedAt,1));
    check(r.finishedAt===null||integer(r.finishedAt,r.startedAt));
    return {backupId:r.backupId,manifestId:r.manifestId,targets:targets(r.targets),startedAt:r.startedAt,finishedAt:r.finishedAt};
  });
  const drills=(input.drills??[]).map(r=>{
    fields(r,['backupId', 'drillId', 'manifestId', 'policyId', 'requiredChecks', 'state', 'startedAt', 'finishedAt']);
    check(hex(r?.backupId)&&hex(r.drillId)&&hex(r.manifestId)&&hex(r.policyId));
    check(['running','passed','failed'].includes(r.state)&&Array.isArray(r.requiredChecks)&&r.requiredChecks.length<=64);
    const requiredChecks=[...r.requiredChecks];
    check(requiredChecks.every(x=>id(x,96))&&new Set(requiredChecks).size===requiredChecks.length);
    check(integer(r.startedAt,1)&&(r.finishedAt===null||integer(r.finishedAt,r.startedAt))&&(r.state==='running')===(r.finishedAt===null));
    // Drill outcomes are historical only. They are never promoted to fresh proof.
    return {backupId:r.backupId,drillId:r.drillId,manifestId:r.manifestId,policyId:r.policyId,requiredChecks:requiredChecks.sort(),state:r.state,startedAt:r.startedAt,finishedAt:r.finishedAt};
  });
  const holds=(input.holds??[]).map(r=>{
    fields(r,['backupId', 'holdId', 'reasonCode', 'createdAt', 'active']);
    check(hex(r?.backupId)&&hex(r.holdId)&&id(r.reasonCode,96)&&integer(r.createdAt,1)&&typeof r.active==='boolean');
    return {backupId:r.backupId,holdId:r.holdId,reasonCode:r.reasonCode,createdAt:r.createdAt,active:r.active};
  });
  const audit=(input.audit??[]).map(r=>{
    fields(r,['eventId', 'eventType', 'occurredAt', 'actorRef', 'subjectId']);
    check(hex(r?.eventId)&&id(r.eventType,96)&&integer(r.occurredAt,1));
    check(r.actorRef===null||hex(r.actorRef));
    check(r.subjectId===undefined||r.subjectId===null||hex(r.subjectId));
    return {eventId:r.eventId,eventType:r.eventType,occurredAt:r.occurredAt,actorRef:r.actorRef??null,subjectId:r.subjectId??null};
  });
  for(const rows of [catalog,deliveryJobs,passportJobs,retention,drills,holds,audit])check(rows.length<=100000);
  unique(catalog,r=>r.backupId);unique(deliveryJobs,r=>r.backupId);unique(passportJobs,r=>r.backupId);
  unique(retention,r=>r.backupId);unique(drills,r=>r.drillId);unique(holds,r=>r.holdId);unique(audit,r=>r.eventId);
  const catalogById=new Map(catalog.map(r=>[r.backupId,r]));
  for(const row of [...deliveryJobs,...passportJobs,...retention,...drills,...holds]){
    const parent=catalogById.get(row.backupId);check(parent&&parent.state!=='reserved');
    if(row.manifestId)check(parent.manifestId===row.manifestId);
  }
  return {
    formatVersion:BACKUP_CONTROL_FORMAT_VERSION,schemaVersion:input.schemaVersion,
    applicationId:input.applicationId,environment:input.environment,
    snapshotId:input.snapshotId,generation:input.generation,previousDigest:input.previousDigest,
    createdAt:input.createdAt,
    catalog:sort(catalog,r=>r.backupId),
    deliveryJobs:sort(deliveryJobs,r=>r.backupId),
    passportJobs:sort(passportJobs,r=>r.backupId),
    schedule:normalizedSchedule,
    retention:sort(retention,r=>r.backupId),
    drills:sort(drills,r=>r.drillId),
    holds:sort(holds,r=>r.holdId),
    audit:sort(audit,r=>r.eventId)
  };
}
function wire(s){
  return [s.formatVersion,s.schemaVersion,s.applicationId,s.environment,s.snapshotId,s.generation,s.previousDigest,s.createdAt,
    s.catalog.map(r=>[r.backupId,r.state,r.manifestId,r.targets,r.createdAt,r.updatedAt,r.pin,r.result]),
    s.deliveryJobs.map(r=>[r.backupId,r.manifestId,r.state,r.attempts,r.totalAttempts,r.nextAttemptAt]),
    s.passportJobs.map(r=>[r.backupId,r.manifestId,r.passportDigest,r.targets,r.verifiedTargets,r.state,r.attempts,r.totalAttempts,r.nextAttemptAt]),
    s.schedule===null?null:[s.schedule.revision,s.schedule.profileId,s.schedule.enabled,s.schedule.intervalSeconds,s.schedule.nextRunAt],
    s.retention.map(r=>[r.backupId,r.manifestId,r.targets,r.startedAt,r.finishedAt]),
    s.drills.map(r=>[r.backupId,r.drillId,r.manifestId,r.policyId,r.requiredChecks,r.state,r.startedAt,r.finishedAt]),
    s.holds.map(r=>[r.backupId,r.holdId,r.reasonCode,r.createdAt,r.active]),
    s.audit.map(r=>[r.eventId,r.eventType,r.occurredAt,r.actorRef,r.subjectId])];
}
function fromWire(w){
  check(Array.isArray(w)&&w.length===16);
  const rows=(v,n)=>{check(Array.isArray(v)&&v.length<=100000);return v.map(r=>{check(Array.isArray(r)&&r.length===n);return r;});};
  return normalize({formatVersion:w[0],schemaVersion:w[1],applicationId:w[2],environment:w[3],snapshotId:w[4],generation:w[5],previousDigest:w[6],createdAt:w[7],
    catalog:rows(w[8],8).map(([backupId,state,manifestId,targets,createdAt,updatedAt,pin,result])=>({backupId,state,manifestId,targets,createdAt,updatedAt,pin,result})),
    deliveryJobs:rows(w[9],6).map(([backupId,manifestId,state,attempts,totalAttempts,nextAttemptAt])=>({backupId,manifestId,state,attempts,totalAttempts,nextAttemptAt})),
    passportJobs:rows(w[10],9).map(([backupId,manifestId,passportDigest,targets,verifiedTargets,state,attempts,totalAttempts,nextAttemptAt])=>({backupId,manifestId,passportDigest,targets,verifiedTargets,state,attempts,totalAttempts,nextAttemptAt})),
    schedule:w[11]===null?null:(check(Array.isArray(w[11])&&w[11].length===5),{revision:w[11][0],profileId:w[11][1],enabled:w[11][2],intervalSeconds:w[11][3],nextRunAt:w[11][4]}),
    retention:rows(w[12],5).map(([backupId,manifestId,targets,startedAt,finishedAt])=>({backupId,manifestId,targets,startedAt,finishedAt})),
    drills:rows(w[13],8).map(([backupId,drillId,manifestId,policyId,requiredChecks,state,startedAt,finishedAt])=>({backupId,drillId,manifestId,policyId,requiredChecks,state,startedAt,finishedAt})),
    holds:rows(w[14],5).map(([backupId,holdId,reasonCode,createdAt,active])=>({backupId,holdId,reasonCode,createdAt,active})),
    audit:rows(w[15],5).map(([eventId,eventType,occurredAt,actorRef,subjectId])=>({eventId,eventType,occurredAt,actorRef,subjectId}))});
}
// Cipher adapter must use a dedicated control-recovery key purpose and authenticate
// the supplied scope, snapshot ID and generation as associated data.
export function createBackupControlSnapshotCodec({cipher}={}){
  check(typeof cipher?.encrypt==='function'&&typeof cipher?.decrypt==='function');
  function context(s){return {applicationId:s.applicationId,environment:s.environment,snapshotId:s.snapshotId,generation:s.generation,purpose:'backup-control-catalog-v2'};}
  return Object.freeze({
    seal(input={}){
      const snapshot=normalize(input),plain=Buffer.from(JSON.stringify(wire(snapshot)));
      try{
        check(plain.length<=MAX_BACKUP_CONTROL_SNAPSHOT_BYTES);
        const bytes=cipher.encrypt({...context(snapshot),bytes:plain});
        check(Buffer.isBuffer(bytes)&&bytes.length>=35&&bytes.length<=MAX_BACKUP_CONTROL_SNAPSHOT_BYTES+4096);
        return {bytes:Buffer.from(bytes),snapshot,digest:digest(bytes),size:bytes.length};
      }finally{plain.fill(0);}
    },
    open(input={}){
      check(Buffer.isBuffer(input.bytes)&&input.bytes.length>=35&&input.bytes.length<=MAX_BACKUP_CONTROL_SNAPSHOT_BYTES+4096);
      check(hex(input.digest)&&digest(input.bytes)===input.digest);
      check(id(input.applicationId,256)&&id(input.environment,128)&&hex(input.snapshotId)&&integer(input.generation,1));
      const plain=cipher.decrypt({applicationId:input.applicationId,environment:input.environment,snapshotId:input.snapshotId,generation:input.generation,purpose:'backup-control-catalog-v2',bytes:input.bytes});
      try{
        check(Buffer.isBuffer(plain)&&plain.length<=MAX_BACKUP_CONTROL_SNAPSHOT_BYTES);
        let parsed;try{parsed=JSON.parse(plain.toString('utf8'));}catch{check(false);}
        const snapshot=fromWire(parsed);
        check(snapshot.applicationId===input.applicationId&&snapshot.environment===input.environment&&snapshot.snapshotId===input.snapshotId&&snapshot.generation===input.generation);
        check(Buffer.from(JSON.stringify(wire(snapshot))).equals(plain));
        return {...snapshot,ciphertextDigest:digest(input.bytes),ciphertextSize:input.bytes.length,restoreVerified:false,eligibility:'unknown'};
      }finally{if(Buffer.isBuffer(plain))plain.fill(0);}
    }
  });
}

