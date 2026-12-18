import {randomBytes} from 'node:crypto';
import {createPostgresBackupCatalog} from './postgres-catalog.js';

const hex=v=>typeof v==='string' && /^[a-f0-9]{64}$/.test(v);
const id=(v,max)=>typeof v==='string' && v.length>=1 && v.length<=max && !/[^\x21-\x7e]/.test(v);
const check=ok=>{if(!ok)throw Error('Invalid backup recovery evidence');};
const where='application_id=$1 AND environment=$2 AND backup_id=$3';
const latest=where+' AND policy_id=$4 ORDER BY sequence_id DESC LIMIT 1';
const baseline=['stream-integrity','isolated-import','application-smoke'];

export function createPostgresBackupRecoveryEvidence({
  pool,manifestCodec,authorize,applicationId,environment,policyId,requiredChecks,maxAgeSeconds=604800
}={}) {
  check(typeof pool?.connect==='function' && typeof pool?.query==='function'
    && typeof manifestCodec?.open==='function' && typeof authorize==='function');
  check(id(applicationId,256) && id(environment,128) && hex(policyId)
    && Number.isInteger(maxAgeSeconds) && maxAgeSeconds>=1 && maxAgeSeconds<=31536000);
  check(Array.isArray(requiredChecks) && requiredChecks.length>=3 && requiredChecks.length<=64
    && new Set(requiredChecks).size===requiredChecks.length
    && requiredChecks.every(c=>typeof c==='string' && /^[a-z][a-z0-9_-]{0,63}$/.test(c))
    && baseline.every(c=>requiredChecks.includes(c)));
  const checks=requiredChecks.slice().sort(),serialized=JSON.stringify(checks);
  const lock=[JSON.stringify(['backup-retention',applicationId,environment])];
  function scope(v) {
    check(v?.applicationId===applicationId && v.environment===environment && hex(v.backupId));
    return {applicationId,environment,backupId:v.backupId,actor:v.actor};
  }
  const args=c=>[applicationId,environment,c.backupId];
  async function gate(c,action) {
    if(await authorize({...c,policyId,action})!==true)throw Error('Backup recovery evidence denied');
  }
  function normalizeResults(results) {
    check(Array.isArray(results) && results.length===checks.length);
    const byId=new Map();
    for(const result of results){
      check(result && checks.includes(result.checkId) && !byId.has(result.checkId) && typeof result.passed==='boolean');
      byId.set(result.checkId,result.passed);
    }
    return checks.map(checkId=>({checkId,passed:byId.get(checkId)}));
  }
  // Serialize starts and completions with retention. The actual drill runs outside
  // this short transaction using the separate recovery guard.
  async function mutate(c,action,fn){
    await gate(c,action);
    const db=await pool.connect();
    let discard=true;
    try{
      await db.query('BEGIN');
      const lockRow=(await db.query('SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS ok',lock)).rows[0];
      if(lockRow?.ok!==true)throw Error('Backup recovery evidence busy');
      const retired=await db.query('SELECT 1 FROM shared_backup_retention WHERE '+where,args(c));
      if(retired.rowCount!==0)throw Error('Backup is retiring or retired');
      const catalog=createPostgresBackupCatalog({pool:db,manifestCodec,authorize});
      const saved=await catalog.read(c);
      if(saved?.state!=='recorded'||saved.result?.allVerified!==true)throw Error('Backup has no completed delivery');
      const manifestId=saved.pin.reference.objectId;
      const job=await db.query("SELECT 1 FROM shared_backup_delivery_jobs WHERE "+where+" AND state='completed' AND manifest_id=$4",
        [...args(c),manifestId]);
      if(job.rowCount!==1)throw Error('Backup has no completed delivery');
      await gate(c,action);
      const output=await fn(db,manifestId);
      await db.query('COMMIT');
      discard=false;
      return output;
    } catch(error) {
      try {await db.query('ROLLBACK');discard=false;}catch{}
      throw error;
    } finally {db.release(discard);}
  }
  async function begin(v={}){
    const c=scope(v);
    return mutate(c,'backup_recovery_drill_begin',async(db,manifestId)=>{
      const drillId=randomBytes(32).toString('hex');
      await db.query("INSERT INTO shared_backup_recovery_drills(application_id,environment,backup_id,drill_id,manifest_id,policy_id,required_checks,state) VALUES($1,$2,$3,$4,$5,$6,$7,'running')",
        [...args(c),drillId,manifestId,policyId,serialized]);
      return {drillId,manifestId,policyId,status:'running',restoreVerified:false};
    });
  }
  async function finish(v={}){
    const c=scope(v);
    check(hex(v.drillId) && hex(v.manifestId));
    const results=normalizeResults(v.results),outcome=results.every(r=>r.passed)?'passed':'failed';
    return mutate(c,'backup_recovery_drill_finish',async(db,manifestId)=>{
      check(v.manifestId===manifestId);
      const row=(await db.query('SELECT drill_id,state,manifest_id,required_checks FROM shared_backup_recovery_drills WHERE '+latest,[...args(c),policyId])).rows[0];
      if(row?.drill_id!==v.drillId || row.state!=='running')throw Error('Backup recovery drill superseded or closed');
      check(row.manifest_id===manifestId && row.required_checks===serialized);
      const done=await db.query("UPDATE shared_backup_recovery_drills SET state=$5,results=$6,finished_at=clock_timestamp() WHERE "+where+" AND drill_id=$4 AND state='running'",
        [...args(c),v.drillId,outcome,JSON.stringify(results)]);
      check(done.rowCount===1);
      return {drillId:v.drillId,manifestId,policyId,status:outcome};
    });
  }
  async function read(v={}){
    const c=scope(v);
    await gate(c,'backup_recovery_drill_read');
    const r=(await pool.query(
      "SELECT d.drill_id,d.manifest_id,d.state,d.required_checks,d.results,d.started_at,d.finished_at,"+
      "CASE WHEN d.state='passed' AND d.started_at >= statement_timestamp()-($5::int*interval '1 second') "+
      "AND d.started_at<=statement_timestamp() AND d.finished_at>=d.started_at AND d.finished_at<=statement_timestamp() AND c.state='recorded' AND j.state='completed' AND j.manifest_id=d.manifest_id "+
      "AND r.backup_id IS NULL THEN true ELSE false END AS fresh "+
      "FROM (SELECT * FROM shared_backup_recovery_drills WHERE "+latest+") d "+
      "JOIN shared_backup_catalog c USING(application_id,environment,backup_id) "+
      "LEFT JOIN shared_backup_delivery_jobs j USING(application_id,environment,backup_id) "+
      "LEFT JOIN shared_backup_retention r USING(application_id,environment,backup_id)",
      [...args(c),policyId,maxAgeSeconds])).rows[0];
    await gate(c,'backup_recovery_drill_read');
    if(!r)return null;
    check(hex(r.drill_id) && hex(r.manifest_id) && ['running','passed','failed'].includes(r.state));
    // A changed required-check configuration must never reuse an old attestation.
    if(r.required_checks!==serialized)return {drillId:r.drill_id,manifestId:r.manifest_id,policyId,status:'policy-mismatch',restoreVerified:false};
    let results=null;
    if(r.state!=='running'){
      results=normalizeResults(JSON.parse(r.results));
      check((r.state==='passed')===results.every(x=>x.passed));
    }
    return {drillId:r.drill_id,manifestId:r.manifest_id,policyId,status:r.state,results,
      startedAt:r.started_at.toISOString(),finishedAt:r.finished_at?.toISOString()??null,
      restoreVerified:r.fresh===true && r.state==='passed'};
  }
  // Read only: retention already holds the scope advisory lock.
  async function isVerified(v={}){
    check(hex(v.manifestId));
    const proof=await read(v);
    return proof?.restoreVerified===true && proof.manifestId===v.manifestId;
  }
  return Object.freeze({begin,finish,read,isVerified});
}
