import {randomBytes} from 'node:crypto';
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=(v,max)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
const invalid=()=>{throw Error('Invalid backup delivery job');};
function scope(v,job=true){
  if(!id(v?.applicationId,256)||!id(v.environment,128)||(job&&!hex(v.backupId)))invalid();
  return {applicationId:v.applicationId,environment:v.environment,...(job?{backupId:v.backupId}:{})};
}
function targets(v){if(!Array.isArray(v)||v.length<1||v.length>32||new Set(v).size!==v.length||v.some(x=>typeof x!=='string'||!/^[a-z][a-z0-9_-]{0,63}$/.test(x)))invalid();return v;}
function pinned(saved){
  if(!['pinned','recorded'].includes(saved?.state)||!hex(saved.pin?.reference?.objectId))invalid();
  const all=targets(saved.targets),eligible=targets(saved.pin.eligibleTargets);
  if(all.length!==eligible.length||!all.every(t=>eligible.includes(t)))invalid();
  if(saved.state==='recorded'&&(saved.result?.allVerified!==true||saved.result.reference?.objectId!==saved.pin.reference.objectId))invalid();
  return saved.pin.reference.objectId;
}
function timestamp(v){if(!(v instanceof Date)||!Number.isFinite(v.getTime()))invalid();return v.toISOString();}
export function createPostgresBackupDeliveryJobs({pool,catalog,authorize}={}){
  if(typeof pool?.query!=='function'||typeof catalog?.read!=='function'||typeof authorize!=='function')invalid();
  const where='application_id=$1 AND environment=$2 AND backup_id=$3';
  const baseArgs=c=>[c.applicationId,c.environment],args=c=>[...baseArgs(c),c.backupId];
  async function gate(c,actor,action){if(await authorize({...c,actor,action})!==true)throw Error('Backup delivery job denied');}
  const actions={enqueue:'backup_delivery_enqueue',claim:'backup_delivery_claim',active:'backup_delivery_active',settle:'backup_delivery_settle',read:'backup_delivery_read'};
  return Object.freeze({
    async enqueue(v={}){
      const c=scope(v),delay=v.delaySeconds??0;
      if(!Number.isInteger(delay)||delay<0||delay>86400)invalid();
      await gate(c,v.actor,actions.enqueue);
      const manifestId=pinned(await catalog.read({...c,actor:v.actor}));
      await gate(c,v.actor,actions.enqueue);
      const sql="INSERT INTO shared_backup_delivery_jobs(application_id,environment,backup_id,manifest_id,next_attempt_at) VALUES($1,$2,$3,$4,clock_timestamp()+($5::integer*interval '1 second')) ON CONFLICT DO NOTHING";
      if((await pool.query(sql,[...args(c),manifestId,delay])).rowCount===1)return {status:'queued',backupId:c.backupId};
      const old=(await pool.query('SELECT manifest_id FROM shared_backup_delivery_jobs WHERE '+where,args(c))).rows[0];
      if(old?.manifest_id!==manifestId)throw Error('Backup delivery manifest conflict');
      await gate(c,v.actor,actions.enqueue);return {status:'exists',backupId:c.backupId};
    },
    async claim(v={}){
      const c=scope(v,false),seconds=v.leaseSeconds??300;
      if(!Number.isInteger(seconds)||seconds<5||seconds>3600)invalid();
      await gate(c,v.actor,actions.claim);
      const leaseToken=randomBytes(32).toString('hex');
      const sql="WITH candidate AS (SELECT application_id,environment,backup_id FROM shared_backup_delivery_jobs WHERE application_id=$1 AND environment=$2 AND ((state='pending' AND next_attempt_at<=clock_timestamp()) OR (state='leased' AND lease_until<=clock_timestamp())) ORDER BY next_attempt_at,backup_id LIMIT 1 FOR UPDATE SKIP LOCKED) UPDATE shared_backup_delivery_jobs j SET state='leased',lease_token=$3,lease_until=clock_timestamp()+($4::integer*interval '1 second'),attempts=LEAST(j.attempts::bigint+1,2147483647)::integer FROM candidate c WHERE j.application_id=c.application_id AND j.environment=c.environment AND j.backup_id=c.backup_id RETURNING j.backup_id,j.manifest_id,j.attempts";
      const r=(await pool.query(sql,[...baseArgs(c),leaseToken,seconds])).rows[0];
      await gate(c,v.actor,actions.claim);if(!r)return null;
      if(!hex(r.backup_id)||!hex(r.manifest_id)||!Number.isInteger(r.attempts)||r.attempts<1)invalid();
      const job={...c,backupId:r.backup_id};
      await gate(job,v.actor,actions.claim);
      return {...job,manifestId:r.manifest_id,leaseToken,attempts:r.attempts};
    },
    async active(v={}){
      const c=scope(v);
      if(!hex(v.leaseToken))invalid();
      await gate(c,v.actor,actions.active);
      const sql="SELECT 1 FROM shared_backup_delivery_jobs WHERE "+where+" AND state='leased' AND lease_token=$4 AND lease_until>clock_timestamp()";
      const ok=(await pool.query(sql,[...args(c),v.leaseToken])).rowCount===1;
      await gate(c,v.actor,actions.active);return ok;
    },
    async settle(v={}){
      const c=scope(v),completed=v.completed,delay=v.retryDelaySeconds??60;
      if(!hex(v.leaseToken)||typeof completed!=='boolean'||!Number.isInteger(delay)||delay<1||delay>86400)invalid();
      await gate(c,v.actor,actions.settle);
      let manifestId=null;
      if(completed){
        const saved=await catalog.read({...c,actor:v.actor});
        if(saved?.state!=='recorded'||saved.result?.allVerified!==true)throw Error('Backup delivery is not complete');
        manifestId=pinned(saved);
      }
      await gate(c,v.actor,actions.settle);
      const sql="UPDATE shared_backup_delivery_jobs SET state=$5,lease_token=NULL,lease_until=NULL,next_attempt_at=clock_timestamp()+($6::integer*interval '1 second') WHERE "+where+" AND state='leased' AND lease_token=$4 AND lease_until>clock_timestamp() AND ($7::varchar IS NULL OR manifest_id=$7)";
      return (await pool.query(sql,[...args(c),v.leaseToken,completed?'completed':'pending',completed?0:delay,manifestId])).rowCount===1;
    },
    async read(v={}){
      const c=scope(v);await gate(c,v.actor,actions.read);
      const r=(await pool.query('SELECT manifest_id,state,attempts,next_attempt_at,lease_until FROM shared_backup_delivery_jobs WHERE '+where,args(c))).rows[0];
      await gate(c,v.actor,actions.read);if(!r)return null;
      if(!hex(r.manifest_id)||!['pending','leased','completed'].includes(r.state)||!Number.isInteger(r.attempts)||r.attempts<0)invalid();
      return {...c,manifestId:r.manifest_id,state:r.state,attempts:r.attempts,nextAttemptAt:timestamp(r.next_attempt_at),leaseUntil:r.lease_until===null?null:timestamp(r.lease_until),restoreVerified:false};
    }
  });
}
