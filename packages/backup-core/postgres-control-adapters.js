const TABLES=Object.freeze([
  'shared_backup_catalog','shared_backup_retry_spool','shared_backup_delivery_jobs',
  'shared_backup_capture_schedules','shared_backup_retention','shared_backup_health',
  'shared_backup_alerts','shared_backup_recovery_drills','shared_backup_passport_jobs',
  'shared_backup_completion_checkpoints','shared_backup_preservation_holds','shared_backup_control_audit'
].sort());
const validId=(v,max)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^!-~]/.test(v);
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
  'SELECT application_id,environment,event_id,event_type,occurred_at,actor_ref FROM shared_backup_control_audit WHERE application_id=$1 AND environment=$2 ORDER BY event_id LIMIT $3'
);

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
