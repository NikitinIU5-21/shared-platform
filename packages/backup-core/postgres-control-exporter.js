import {createHash} from 'node:crypto';

const HEX=/^[a-f0-9]{64}$/;
const ID=(v,max)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^!-~]/.test(v);
const hex=v=>typeof v==='string'&&v.length===64&&HEX.test(v);
const check=(v,message='Invalid backup control SQL snapshot')=>{if(!v)throw Error(message);};
const MAX_ROWS=100000;
const MAX_SQL_BYTES=16*1024*1024;
const MAX_SQL_BYTES_HARD=64*1024*1024;
const SUPPORTED_SCHEMA_VERSIONS=new Set([38,39]);

function parseJson(value,label){
  if(typeof value!=='string')throw Error(`Missing ${label}`);
  try{return JSON.parse(value);}catch{throw Error(`Malformed ${label}`);}
}
function millis(value,label){
  check(value instanceof Date&&Number.isFinite(value.getTime()),`Invalid ${label}`);
  const result=value.getTime();check(Number.isSafeInteger(result)&&result>0,`Invalid ${label}`);return result;
}
function scoped(input){
  check(input && Object.keys(input).every(k=>['applicationId','environment','snapshotId','generation','previousDigest','createdAt','actor'].includes(k)));
  check(ID(input?.applicationId,256)&&ID(input?.environment,128)&&hex(input?.snapshotId));
  check(Number.isSafeInteger(input.generation)&&input.generation>=1);
  check(input.generation===1?input.previousDigest===null:hex(input.previousDigest));
  check(Number.isSafeInteger(input.createdAt)&&input.createdAt>0);
  return {applicationId:input.applicationId,environment:input.environment};
}
function boundedRows(rows,label,limit){
  check(Array.isArray(rows),`Invalid ${label} rows`);
  check(rows.length<=limit,`${label} row limit reached`);
  return rows;
}
function parseTargets(value,label,allowEmpty=false){
  const rows=typeof value==='string'?parseJson(value,label):value;
  check(Array.isArray(rows)&&(allowEmpty?rows.length>=0:rows.length>=1)&&rows.length<=32,`Invalid ${label}`);
  check(rows.every(x=>typeof x==='string'&&!/[^a-z0-9_-]/.test(x)&&/^[a-z][a-z0-9_-]{0,63}$/.test(x))&&new Set(rows).size===rows.length,`Invalid ${label}`);
  return rows;
}
function parseNullableHex(value,label){check(value===null||hex(value),`Invalid ${label}`);return value;}
function rowByteLength(row){
  check(row&&typeof row==='object'&&!Array.isArray(row),'Invalid SQL result row');
  let total=0;
  for(const [key,value] of Object.entries(row)){
    total+=Buffer.byteLength(key)+1;
    if(value===null||value===undefined)total+=1;
    else if(typeof value==='string')total+=Buffer.byteLength(value);
    else if(typeof value==='number')total+=8;
    else if(typeof value==='boolean')total+=1;
    else if(value instanceof Date)total+=8;
    else if(Buffer.isBuffer(value))total+=value.length;
    else total+=Buffer.byteLength(JSON.stringify(value));
  }
  return total;
}
function assertTrustedTargets(values,allowed,label){
  for(const target of values)check(allowed.has(target),`Untrusted ${label} target: ${target}`);
}
async function readTargetSnapshot(registry,scope,actor){
  const value=await registry.readSnapshot({...scope,actor});
  check(value&&ID(value.revision,128),'Invalid trusted target registry revision');
  const targets=parseTargets(value.targets,'trusted target registry');
  return {revision:value.revision,targets:[...targets].sort()};
}

function mapCatalog(row,allowedTargets){
  check(hex(row.backup_id)&&['reserved','pinned','recorded'].includes(row.state));
  const targets=parseTargets(row.targets,'catalog targets');
  assertTrustedTargets(targets,allowedTargets,'catalog');
  let manifestId=null;
  if(row.state!=='reserved'){
    const pin=parseJson(row.pin,'catalog pin');
    manifestId=pin?.reference?.objectId;
    check(hex(manifestId)&&Number.isSafeInteger(pin.reference.size)&&pin.reference.size>=35&&typeof pin.reference.keyId==='string');
    const eligible=parseTargets(pin.eligibleTargets,'catalog eligible targets');
    assertTrustedTargets(eligible,allowedTargets,'catalog pin');
    check(eligible.length===targets.length&&targets.every(t=>eligible.includes(t)),'Partial target pins are not representable in control snapshot v1');
  }else check(row.pin===null&&row.result===null);
  if(row.state==='recorded'){
    const result=parseJson(row.result,'catalog result');
    check(result?.reference?.objectId===manifestId&&result.allVerified===true&&Array.isArray(result.completeTargets)&&result.completeTargets.length===targets.length&&targets.every(t=>result.completeTargets.includes(t)),'Recorded catalog result is not fully verified');
  }else check(row.result===null,'Unexpected catalog result before recorded state');
  return {backupId:row.backup_id,state:row.state,manifestId,targets,createdAt:millis(row.created_at,'catalog created_at'),updatedAt:millis(row.updated_at,'catalog updated_at')};
}
function mapDelivery(row){
  check(hex(row.backup_id)&&hex(row.manifest_id)&&['pending','leased','completed'].includes(row.state));
  check(Number.isSafeInteger(row.attempts)&&row.attempts>=0);
  return {backupId:row.backup_id,manifestId:row.manifest_id,state:row.state==='leased'?'pending':row.state,attempts:row.attempts,totalAttempts:row.attempts,nextAttemptAt:millis(row.next_attempt_at,'delivery next_attempt_at')};
}
function mapPassport(row){
  check(hex(row.backup_id)&&hex(row.manifest_id)&&hex(row.passport_digest));
  check(['pending','leased','completed','blocked'].includes(row.state));
  check(Number.isSafeInteger(row.attempts)&&row.attempts>=0&&Number.isSafeInteger(row.total_attempts)&&row.total_attempts>=0);
  const targets=parseTargets(row.targets,'passport targets');
  const verified=parseTargets(row.verified_targets,'passport verified targets',true);
  check(verified.every((t,i)=>t===targets[i])&&(row.state==='completed')===(verified.length===targets.length),'Invalid passport verification prefix');
  check(Number.isSafeInteger(row.max_attempts)&&row.max_attempts>=1&&row.max_attempts<=100&&row.attempts<=row.max_attempts&&row.total_attempts>=row.attempts);
  return {backupId:row.backup_id,manifestId:row.manifest_id,passportDigest:row.passport_digest,targets,verifiedTargets:verified,state:row.state==='leased'?'pending':row.state,attempts:row.attempts,totalAttempts:row.total_attempts,nextAttemptAt:millis(row.next_attempt_at,'passport next_attempt_at')};
}
function mapRetention(row){
  check(hex(row.backup_id)&&hex(row.manifest_id));
  return {backupId:row.backup_id,manifestId:row.manifest_id,targets:parseTargets(row.targets,'retention targets'),startedAt:millis(row.started_at,'retention started_at'),finishedAt:row.finished_at===null?null:millis(row.finished_at,'retention finished_at')};
}
function mapDrill(row){
  check(hex(row.backup_id)&&hex(row.drill_id)&&hex(row.manifest_id)&&hex(row.policy_id));
  check(['running','passed','failed'].includes(row.state));
  const requiredChecks=parseJson(row.required_checks,'recovery drill required_checks');
  check(Array.isArray(requiredChecks)&&requiredChecks.length<=64&&requiredChecks.every(x=>ID(x,96))&&new Set(requiredChecks).size===requiredChecks.length);
  return {backupId:row.backup_id,drillId:row.drill_id,manifestId:row.manifest_id,policyId:row.policy_id,requiredChecks,state:row.state,startedAt:millis(row.started_at,'drill started_at'),finishedAt:row.finished_at===null?null:millis(row.finished_at,'drill finished_at')};
}
function mapSchedule(row){
  if(!row)return null;
  check(Number.isSafeInteger(row.revision)&&row.revision>=1&&hex(row.profile_id)&&typeof row.enabled==='boolean');
  check(Number.isSafeInteger(row.interval_seconds)&&row.interval_seconds>=300&&row.interval_seconds<=2592000);
  return {revision:row.revision,profileId:row.profile_id,enabled:row.enabled,intervalSeconds:row.interval_seconds,nextRunAt:millis(row.next_run_at,'schedule next_run_at')};
}
function mapHold(row){
  check(hex(row.backup_id)&&hex(row.hold_id)&&ID(row.reason_code,96)&&typeof row.active==='boolean');
  return {backupId:row.backup_id,holdId:row.hold_id,reasonCode:row.reason_code,createdAt:millis(row.created_at,'hold created_at'),active:row.active};
}
function mapAudit(row){
  check(hex(row.event_id)&&ID(row.event_type,96));
  check(row.actor_ref===null||hex(row.actor_ref));
  return {eventId:row.event_id,eventType:row.event_type,occurredAt:millis(row.occurred_at,'audit occurred_at'),actorRef:row.actor_ref??null};
}

/**
 * PostgreSQL exporter for the Backup Control Catalog schema (migrations 029–038).
 *
 * withMaintenanceBarrier must hold a trusted application/environment-wide
 * mutation fence for the entire callback. holdsReader and auditReader must
 * read their complete scoped sources using the supplied transaction connection.
 * They are mandatory because migrations 029–038 do not define those sources.
 */
export function createPostgresBackupControlExporter({
  pool,codec,authorize,withMaintenanceBarrier,schemaRegistry,
  holdsReader,auditReader,targetRegistry,maxRows=MAX_ROWS,maxSqlBytes=MAX_SQL_BYTES
}={}){
  check(typeof pool?.connect==='function'&&typeof codec?.seal==='function'&&typeof authorize==='function'&&
    typeof withMaintenanceBarrier==='function'&&typeof schemaRegistry?.readVersion==='function'&&
    typeof holdsReader==='function'&&typeof auditReader==='function'&&typeof targetRegistry?.readSnapshot==='function');
  check(Number.isSafeInteger(maxRows)&&maxRows>=1&&maxRows<=MAX_ROWS);
  check(Number.isSafeInteger(maxSqlBytes)&&maxSqlBytes>=1024&&maxSqlBytes<=MAX_SQL_BYTES_HARD);

  async function gate(scope,actor,action){
    if(await authorize({...scope,actor,action})!==true)throw Error('Backup control snapshot authorization denied');
  }
  async function exportSnapshot(input={}){
    const scope=scoped(input),actor=input.actor;
    await gate(scope,actor,'backup_control_snapshot_export');
    return withMaintenanceBarrier({...scope,actor,action:'backup_control_snapshot_export'},async barrier=>{
      check(typeof barrier?.assertHeld==='function','Maintenance barrier not held');
      const assertHeld=async()=>check(await barrier.assertHeld()===true,'Maintenance barrier lost');
      await assertHeld();
      await gate(scope,actor,'backup_control_snapshot_export');
      const db=await pool.connect();let begun=false,discard=true;
      try{
        await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');begun=true;
        const version=await schemaRegistry.readVersion(db,{...scope,actor});
        check(SUPPORTED_SCHEMA_VERSIONS.has(version),'Unsupported Backup Control Catalog schema version');
        const registrySnapshot=await readTargetSnapshot(targetRegistry,scope,actor);
        const allowedTargets=new Set(registrySnapshot.targets);
        const args=[scope.applicationId,scope.environment,maxRows+1];
        const budget={used:0};
        const accountSqlBytes=(rows,label)=>{
          for(const row of rows){
            budget.used+=rowByteLength(row);
            check(Number.isSafeInteger(budget.used)&&budget.used<=maxSqlBytes,`SQL byte budget exceeded while reading ${label}`);
          }
          return rows;
        };
        const fenced=async(read)=>{await assertHeld();const rows=await read();await assertHeld();return rows;};
        const query=async(sql,label)=>fenced(async()=>{
          const rows=boundedRows((await db.query(sql,args)).rows,label,maxRows);
          for(const row of rows)check(row.application_id===scope.applicationId&&row.environment===scope.environment,'SQL source scope mismatch');
          return accountSqlBytes(rows,label);
        });
        const catalogRows=await query('SELECT application_id,environment,backup_id,state,CASE WHEN octet_length(targets)<=4096 THEN targets END AS targets,CASE WHEN pin IS NULL THEN NULL ELSE jsonb_build_object(\'reference\',jsonb_build_object(\'objectId\',pin::jsonb#>\'{reference,objectId}\',\'size\',pin::jsonb#>\'{reference,size}\',\'keyId\',pin::jsonb#>\'{reference,keyId}\'),\'eligibleTargets\',pin::jsonb->\'eligibleTargets\')::text END AS pin,CASE WHEN result IS NULL THEN NULL ELSE jsonb_build_object(\'reference\',jsonb_build_object(\'objectId\',result::jsonb#>\'{reference,objectId}\'),\'allVerified\',result::jsonb->\'allVerified\',\'completeTargets\',result::jsonb->\'completeTargets\')::text END AS result,created_at,updated_at FROM shared_backup_catalog WHERE application_id=$1 AND environment=$2 ORDER BY backup_id LIMIT $3','catalog');
        const deliveryRows=await query('SELECT application_id,environment,backup_id,manifest_id,state,attempts,next_attempt_at FROM shared_backup_delivery_jobs WHERE application_id=$1 AND environment=$2 ORDER BY backup_id LIMIT $3','delivery jobs');
        const passportRows=await query('SELECT application_id,environment,backup_id,manifest_id,passport_digest,targets,verified_targets,state,attempts,max_attempts,total_attempts,next_attempt_at FROM shared_backup_passport_jobs WHERE application_id=$1 AND environment=$2 ORDER BY backup_id LIMIT $3','passport jobs');
        const scheduleRows=await query('SELECT application_id,environment,revision,profile_id,enabled,interval_seconds,next_run_at FROM shared_backup_capture_schedules WHERE application_id=$1 AND environment=$2 LIMIT $3','capture schedule');
        const retentionRows=await query('SELECT application_id,environment,backup_id,manifest_id,targets,started_at,finished_at FROM shared_backup_retention WHERE application_id=$1 AND environment=$2 ORDER BY backup_id LIMIT $3','retention');
        const drillRows=await query('SELECT application_id,environment,backup_id,drill_id,manifest_id,policy_id,required_checks,state,started_at,finished_at FROM shared_backup_recovery_drills WHERE application_id=$1 AND environment=$2 ORDER BY sequence_id LIMIT $3','recovery drills');
        const holdRows=await fenced(async()=>accountSqlBytes(boundedRows(await holdsReader(db,{...scope,actor,limit:maxRows+1}), 'preservation holds',maxRows),'preservation holds'));
        const auditRows=await fenced(async()=>accountSqlBytes(boundedRows(await auditReader(db,{...scope,actor,limit:maxRows+1}), 'audit events',maxRows),'audit events'));
        check(scheduleRows.length<=1,'Duplicate capture schedules');
        const catalog=catalogRows.map(row=>mapCatalog(row,allowedTargets));
        const deliveryJobs=deliveryRows.map(mapDelivery);
        const passportJobs=passportRows.map(mapPassport);
        for(const row of passportJobs){assertTrustedTargets(row.targets,allowedTargets,'passport');assertTrustedTargets(row.verifiedTargets,allowedTargets,'passport checkpoint');}
        const retention=retentionRows.map(mapRetention);
        for(const row of retention)assertTrustedTargets(row.targets,allowedTargets,'retention');
        const drills=drillRows.map(mapDrill);
        for(const row of [...holdRows,...auditRows])check(row.application_id===scope.applicationId&&row.environment===scope.environment,'Supplemental source scope mismatch');
        const holds=holdRows.map(mapHold);
        const audit=auditRows.map(mapAudit);
        const catalogById=new Map(catalog.map(row=>[row.backupId,row]));
        for(const row of [...deliveryJobs,...passportJobs,...retention,...drills,...holds]){
          const parent=catalogById.get(row.backupId);
          check(parent&&parent.state!=='reserved','Control catalog child references missing/incomplete backup');
          if(row.manifestId!==undefined)check(parent.manifestId===row.manifestId,'Control catalog manifest mismatch');
        }
        check(await schemaRegistry.readVersion(db,{...scope,actor})===version,'Schema version changed during export');
        const finalRegistrySnapshot=await readTargetSnapshot(targetRegistry,scope,actor);
        check(finalRegistrySnapshot.revision===registrySnapshot.revision&&JSON.stringify(finalRegistrySnapshot.targets)===JSON.stringify(registrySnapshot.targets),'Trusted target registry changed during export');
        await gate(scope,actor,'backup_control_snapshot_export');
        await assertHeld();
        const sealed=codec.seal({
          ...scope,snapshotId:input.snapshotId,generation:input.generation,
          previousDigest:input.previousDigest,createdAt:input.createdAt,schemaVersion:version,
          catalog,deliveryJobs,passportJobs,schedule:mapSchedule(scheduleRows[0]??null),
          retention,drills,holds,audit
        });
        check(Buffer.isBuffer(sealed?.bytes)&&hex(sealed.digest)&&sealed.size===sealed.bytes.length&&createHash('sha256').update(sealed.bytes).digest('hex')===sealed.digest);
        await assertHeld();
        await db.query('COMMIT');begun=false;discard=false;
        await gate(scope,actor,'backup_control_snapshot_export');
        await assertHeld();
        return {bytes:Buffer.from(sealed.bytes),digest:sealed.digest,size:sealed.size,snapshotId:input.snapshotId,generation:input.generation,schemaVersion:version};
      }finally{
        try{if(begun){await db.query('ROLLBACK');discard=false;}}finally{db.release(discard);}
      }
    });
  }
  return Object.freeze({export:exportSnapshot});
}

