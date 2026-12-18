import {randomBytes} from 'node:crypto';
const TABLES=Object.freeze([
  'shared_backup_catalog','shared_backup_retry_spool','shared_backup_delivery_jobs',
  'shared_backup_capture_schedules','shared_backup_retention','shared_backup_health',
  'shared_backup_alerts','shared_backup_recovery_drills','shared_backup_passport_jobs',
  'shared_backup_completion_checkpoints','shared_backup_preservation_holds','shared_backup_control_audit'
].sort());
const validId=(v,max)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^!-~]/.test(v);
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function args(scope){
  if(!validId(scope?.applicationId,256)||!validId(scope?.environment,128))throw Error('Invalid control source scope');
  return [scope.applicationId,scope.environment];
}
function reader(sql){
  return async(db,scope)=>{
    const params=args(scope);
    if(!Number.isSafeInteger(scope.limit)||scope.limit<2||scope.limit>100001)throw Error('Invalid control source limit');
    const {rows}=await db.query(sql,[...params,scope.limit]);
    if(!Array.isArray(rows)||rows.length>=scope.limit)throw Error('Control source row limit reached');
    if(rows.some(r=>r.application_id!==params[0]||r.environment!==params[1]))throw Error('Control source scope mismatch');
    return rows;
  };
}
export const readPostgresPreservationHolds=reader(
  'SELECT application_id,environment,backup_id,hold_id,reason_code,created_at,active FROM shared_backup_preservation_holds WHERE application_id=$1 AND environment=$2 ORDER BY hold_id LIMIT $3'
);
export const readPostgresControlAudit=reader(
  'SELECT application_id,environment,event_id,event_type,occurred_at,actor_ref,subject_id FROM shared_backup_control_audit WHERE application_id=$1 AND environment=$2 ORDER BY event_id LIMIT $3'
);

function validAudit(v){
  if(!hex(v?.eventId)||!validId(v?.eventType,96)||v.actorRef!=null&&!hex(v.actorRef)||v.subjectId!==undefined&&v.subjectId!==null&&!hex(v.subjectId))
    throw Error('Invalid backup control audit event');
}
export async function appendPostgresControlAudit(db,event){
  args(event);validAudit(event);
  const {rowCount}=await db.query(
    'INSERT INTO shared_backup_control_audit(application_id,environment,event_id,event_type,subject_id,actor_ref) VALUES($1,$2,$3,$4,$5,$6)',
    [event.applicationId,event.environment,event.eventId,event.eventType,event.subjectId??null,event.actorRef??null]
  );
  if(rowCount!==1)throw Error('Backup control audit append failed');
  return {eventId:event.eventId,eventType:event.eventType};
}

/** Append-only audit and transactional preservation-hold lifecycle. */
export function createPostgresPreservationHoldStore({pool,authorize,createId=()=>randomBytes(32).toString('hex')}={}){
  if(typeof pool?.connect!=='function'||typeof authorize!=='function'||typeof createId!=='function')
    throw Error('Invalid preservation hold store configuration');
  async function gate(scope,actor,action){
    if(await authorize({...scope,actor,action})!==true)throw Error('Backup preservation hold denied');
  }
  async function transaction(run){
    const db=await pool.connect();let begun=false,discard=true;
    try{await db.query('BEGIN');begun=true;const result=await run(db);await db.query('COMMIT');begun=false;discard=false;return result;}
    finally{try{if(begun){await db.query('ROLLBACK');discard=false;}}finally{db.release(discard);}}
  }
  return Object.freeze({
    async create(input={}){
      const scope={applicationId:input.applicationId,environment:input.environment,backupId:input.backupId};
      args(scope);if(!hex(scope.backupId)||!validId(input.reasonCode,96)||!/^[-!~\x21-\x7e]+$/.test(input.reasonCode))throw Error('Invalid preservation hold');
      await gate(scope,input.actor,'backup_preservation_hold_create');
      const holdId=input.holdId??createId(),eventId=createId();
      if(!hex(holdId)||!hex(eventId))throw Error('Invalid preservation hold identity');
      return transaction(async db=>{
        const parent=await db.query('SELECT state FROM shared_backup_catalog WHERE application_id=$1 AND environment=$2 AND backup_id=$3 FOR UPDATE',[scope.applicationId,scope.environment,scope.backupId]);
        if(parent.rowCount!==1||parent.rows[0].state!=='recorded')throw Error('Only a recorded backup can be held');
        const started=await db.query('SELECT 1 FROM shared_backup_retention WHERE application_id=$1 AND environment=$2 AND backup_id=$3 AND started_at IS NOT NULL',[scope.applicationId,scope.environment,scope.backupId]);
        if(started.rowCount)throw Error('Retention already started; new preservation hold denied');
        await gate(scope,input.actor,'backup_preservation_hold_create');
        await appendPostgresControlAudit(db,{...scope,eventId,eventType:'hold-created',subjectId:holdId,actorRef:input.actorRef??null});
        const inserted=await db.query('INSERT INTO shared_backup_preservation_holds(application_id,environment,backup_id,hold_id,reason_code,active) VALUES($1,$2,$3,$4,$5,true) ON CONFLICT DO NOTHING RETURNING hold_id',[scope.applicationId,scope.environment,scope.backupId,holdId,input.reasonCode]);
        if(inserted.rowCount!==1)throw Error('Preservation hold already exists');
        await gate(scope,input.actor,'backup_preservation_hold_create');
        return {backupId:scope.backupId,holdId,active:true,eventId};
      });
    },
    async release(input={}){
      const scope={applicationId:input.applicationId,environment:input.environment,holdId:input.holdId};
      const [applicationId,environment]=args(scope);
      if(!hex(scope.holdId))throw Error('Invalid preservation hold identity');
      await gate(scope,input.actor,'backup_preservation_hold_release');
      return transaction(async db=>{
        const found=await db.query('SELECT backup_id,active FROM shared_backup_preservation_holds WHERE application_id=$1 AND environment=$2 AND hold_id=$3 FOR UPDATE',[applicationId,environment,scope.holdId]);
        if(found.rowCount!==1)return {released:false,holdId:scope.holdId};
        const backupId=found.rows[0].backup_id;
        const lock=await db.query('SELECT backup_id FROM shared_backup_catalog WHERE application_id=$1 AND environment=$2 AND backup_id=$3 FOR UPDATE',[applicationId,environment,backupId]);
        if(lock.rowCount!==1)throw Error('Preservation hold parent is missing');
        if(!found.rows[0].active)return {released:false,holdId:scope.holdId};
        await gate({...scope,backupId},input.actor,'backup_preservation_hold_release');
        const eventId=createId();if(!hex(eventId))throw Error('Invalid audit event identity');
        await appendPostgresControlAudit(db,{applicationId,environment,eventId,eventType:'hold-released',subjectId:scope.holdId,actorRef:input.actorRef??null});
        const changed=await db.query('UPDATE shared_backup_preservation_holds SET active=false WHERE application_id=$1 AND environment=$2 AND hold_id=$3 AND active=true',[applicationId,environment,scope.holdId]);
        if(changed.rowCount!==1)throw Error('Preservation hold release raced');
        await gate({...scope,backupId},input.actor,'backup_preservation_hold_release');
        return {released:true,holdId:scope.holdId,eventId};
      });
    },
    async list(input={}){
      const scope={applicationId:input.applicationId,environment:input.environment};
      args(scope);const limit=input.limit??100;if(!Number.isSafeInteger(limit)||limit<1||limit>1000)throw Error('Invalid preservation hold list limit');
      await gate(scope,input.actor,'backup_preservation_hold_list');
      const db=await pool.connect();
      try{
        const {rows}=await db.query('SELECT backup_id,hold_id,reason_code,created_at,active FROM shared_backup_preservation_holds WHERE application_id=$1 AND environment=$2 ORDER BY created_at,hold_id LIMIT $3',[scope.applicationId,scope.environment,limit+1]);
        if(rows.length>limit)throw Error('Preservation hold list row limit reached');
        await gate(scope,input.actor,'backup_preservation_hold_list');
        return rows.map(r=>({backupId:r.backup_id,holdId:r.hold_id,reasonCode:r.reason_code,createdAt:r.created_at,active:r.active}));
      }finally{db.release();}
    }
  });
}

/**
 * Serialize retention with hold creation using the catalog FK parent row.
 * A hold insert takes the same FOR UPDATE lock in migration 040's trigger.
 * Keep this transaction open until the caller has finished physical deletion.
 */
export async function withPostgresPreservationGuard(db,info,prepare,execute){
  const [applicationId,environment]=args(info);
  if(!hex(info.backupId)||typeof prepare!=='function'||typeof execute!=='function')throw Error('Invalid preservation guard request');
  await db.query('BEGIN');
  let begun=true;
  try{
    const parent=await db.query('SELECT state FROM shared_backup_catalog WHERE application_id=$1 AND environment=$2 AND backup_id=$3 FOR UPDATE',[applicationId,environment,info.backupId]);
    if(parent.rowCount!==1||parent.rows[0].state!=='recorded')throw Error('Retention backup is no longer recorded');
    const held=await db.query('SELECT hold_id FROM shared_backup_preservation_holds WHERE application_id=$1 AND environment=$2 AND backup_id=$3 AND active=true ORDER BY hold_id LIMIT 1',[applicationId,environment,info.backupId]);
    if(held.rowCount){await db.query('ROLLBACK');begun=false;return {status:'held',backupId:info.backupId};}
    const prepared=await prepare();
    await db.query('COMMIT');begun=false;
    return await execute(prepared);
  }finally{if(begun)await db.query('ROLLBACK');}
}

/**
 * Conservative PostgreSQL mutation fence. The tables are locked across ALL
 * scopes, on a dedicated client. The exporter needs a second pooled client.
 * Use only with a trusted fixed search_path and the same database/schema.
 * Does not fence out-of-database side effects or unlisted sources.
 */
export function createPostgresControlMaintenanceBarrier({pool}={}){
  if(typeof pool?.connect!=='function')throw Error('Invalid maintenance barrier pool');
  return async function withMaintenanceBarrier(scope,run){
    args(scope);
    if(typeof run!=='function')throw Error('Invalid maintenance barrier callback');
    const db=await pool.connect();let begun=false,held=false,discard=true;
    const assertHeld=async()=>{
      if(!held)return false;
      const {rows}=await db.query(
        "SELECT count(DISTINCT relation)::integer AS locked FROM pg_locks WHERE pid=pg_backend_pid() AND locktype='relation' AND mode='ShareLock' AND granted AND relation IN (SELECT to_regclass(t) FROM unnest($1::text[]) AS names(t))",
        [TABLES]
      );
      return rows.length===1&&rows[0].locked===TABLES.length;
    };
    try{
      await db.query('BEGIN');begun=true;
      await db.query('LOCK TABLE '+TABLES.join(',')+' IN SHARE MODE NOWAIT');
      held=true;
      if(!await assertHeld())throw Error('Maintenance barrier lost');
      const result=await run(Object.freeze({assertHeld}));
      if(!await assertHeld())throw Error('Maintenance barrier lost');
      held=false;
      await db.query('COMMIT');begun=false;discard=false;
      return result;
    }finally{
      held=false;
      try{if(begun){await db.query('ROLLBACK');discard=false;}}finally{db.release(discard);}
    }
  };
}
