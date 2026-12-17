import {randomBytes} from 'node:crypto';
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=(v,max)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
const invalid=()=>{throw Error('Invalid backup capture schedule');};
const randomId=()=>randomBytes(32).toString('hex');
function scope(v){if(!id(v?.applicationId,256)||!id(v.environment,128))invalid();return {applicationId:v.applicationId,environment:v.environment};}
function lease(v){if(!hex(v.backupId)||!hex(v.leaseToken))invalid();return [v.backupId,v.leaseToken];}
function time(v){if(!(v instanceof Date)||!Number.isFinite(v.getTime()))invalid();return v.toISOString();}
export function createPostgresBackupCaptureSchedules({pool,catalog,deliveryJobs,authorize}={}){
  if(typeof pool?.query!=='function'||typeof catalog?.read!=='function'||typeof deliveryJobs?.read!=='function'||typeof authorize!=='function')invalid();
  const where='application_id=$1 AND environment=$2';
  const leased=where+' AND active_backup_id=$3 AND lease_token=$4 AND lease_until>clock_timestamp()';
  const args=c=>[c.applicationId,c.environment];
  async function gate(c,v,action){if(await authorize({...c,actor:v.actor,action})!==true)throw Error('Backup capture schedule denied');}
  async function jobGate(c,v,action){await gate({...c,backupId:v.backupId},v,action);}
  return Object.freeze({
    async configure(v={}){
      const c=scope(v),rev=v.expectedRevision,delay=v.initialDelaySeconds??0,interval=v.intervalSeconds;
      if(!Number.isInteger(rev)||rev<0||rev>=2147483647||!hex(v.profileId)||typeof v.enabled!=='boolean'||!Number.isInteger(interval)||interval<300||interval>2592000||!Number.isInteger(delay)||delay<0||delay>2592000)invalid();
      await gate(c,v,'backup_schedule_configure');
      const p=[...args(c),v.profileId,v.enabled,interval,delay];
      if(rev===0)return (await pool.query("INSERT INTO shared_backup_capture_schedules(application_id,environment,revision,profile_id,enabled,interval_seconds,next_run_at) VALUES($1,$2,1,$3,$4,$5,clock_timestamp()+($6::integer*interval '1 second')) ON CONFLICT DO NOTHING",p)).rowCount===1;
      // Do not reconfigure a schedule with an unfinished capture or delivery enqueue.
      return (await pool.query("UPDATE shared_backup_capture_schedules SET revision=revision+1,profile_id=$3,enabled=$4,interval_seconds=$5,next_run_at=clock_timestamp()+($6::integer*interval '1 second') WHERE "+where+" AND revision=$7 AND active_backup_id IS NULL AND lease_token IS NULL",[...p,rev])).rowCount===1;
    },
    async claim(v={}){
      const c=scope(v),seconds=v.leaseSeconds??900;
      if(!Number.isInteger(seconds)||seconds<5||seconds>3600)invalid();
      await gate(c,v,'backup_schedule_claim');
      const leaseToken=randomId(),candidate=randomId();
      const sql="UPDATE shared_backup_capture_schedules SET active_backup_id=COALESCE(active_backup_id,$3),lease_token=$4,lease_until=clock_timestamp()+($5::integer*interval '1 second'),attempts=LEAST(attempts::bigint+1,2147483647)::integer WHERE "+where+" AND enabled AND next_run_at<=clock_timestamp() AND (lease_until IS NULL OR lease_until<=clock_timestamp()) RETURNING profile_id,active_backup_id,revision,attempts";
      const r=(await pool.query(sql,[...args(c),candidate,leaseToken,seconds])).rows[0];
      await gate(c,v,'backup_schedule_claim');if(!r)return null;
      if(!hex(r.profile_id)||!hex(r.active_backup_id)||!Number.isInteger(r.revision)||r.revision<1||!Number.isInteger(r.attempts)||r.attempts<1)invalid();
      const job={...c,backupId:r.active_backup_id};await gate(job,v,'backup_schedule_claim');
      return {...job,profileId:r.profile_id,revision:r.revision,leaseToken,attempts:r.attempts};
    },
    async active(v={}){
      const c=scope(v),p=lease(v);await jobGate(c,v,'backup_schedule_active');
      const ok=(await pool.query('SELECT 1 FROM shared_backup_capture_schedules WHERE '+leased,[...args(c),...p])).rowCount===1;
      await jobGate(c,v,'backup_schedule_active');return ok;
    },
    async replaceReserved(v={}){
      const c=scope(v),p=lease(v);await jobGate(c,v,'backup_schedule_replace');
      const saved=await catalog.read({...c,backupId:v.backupId,actor:v.actor});
      // Never replace a pinned snapshot. A reserved ID may contain partial encrypted chunks.
      if(saved?.state!=='reserved')throw Error('Backup capture attempt is not reserved');
      const backupId=randomId();await jobGate(c,v,'backup_schedule_replace');await gate({...c,backupId},v,'backup_schedule_replace');
      const sql='UPDATE shared_backup_capture_schedules SET last_abandoned_backup_id=active_backup_id,active_backup_id=$5 WHERE '+leased;
      return (await pool.query(sql,[...args(c),...p,backupId])).rowCount===1?{backupId}:null;
    },
    async settle(v={}){
      const c=scope(v),p=lease(v),queued=v.queued,delay=v.retryDelaySeconds??60;
      if(typeof queued!=='boolean'||!Number.isInteger(delay)||delay<1||delay>3600)invalid();
      await jobGate(c,v,'backup_schedule_settle');
      if(queued){
        const job={...c,backupId:v.backupId,actor:v.actor};
        const saved=await catalog.read(job),delivery=await deliveryJobs.read(job);
        if(!['pinned','recorded'].includes(saved?.state)||!hex(saved.pin?.reference?.objectId)||delivery?.manifestId!==saved.pin.reference.objectId||!['pending','leased','completed'].includes(delivery?.state))throw Error('Backup capture has no durable delivery job');
      }
      await jobGate(c,v,'backup_schedule_settle');
      const sql=queued?"UPDATE shared_backup_capture_schedules SET last_queued_backup_id=active_backup_id,last_queued_at=clock_timestamp(),active_backup_id=NULL,attempts=0,lease_token=NULL,lease_until=NULL,next_run_at=clock_timestamp()+(interval_seconds*interval '1 second') WHERE "+leased:"UPDATE shared_backup_capture_schedules SET lease_token=NULL,lease_until=NULL,next_run_at=clock_timestamp()+($5::integer*interval '1 second') WHERE "+leased;
      return (await pool.query(sql,[...args(c),...p,...(queued?[]:[delay])])).rowCount===1;
    },
    async read(v={}){
      const c=scope(v);await gate(c,v,'backup_schedule_read');
      const r=(await pool.query('SELECT revision,profile_id,enabled,interval_seconds,next_run_at,active_backup_id,last_queued_backup_id,last_queued_at,last_abandoned_backup_id,attempts,lease_until FROM shared_backup_capture_schedules WHERE '+where,args(c))).rows[0];
      await gate(c,v,'backup_schedule_read');if(!r)return null;
      if(!hex(r.profile_id)||!Number.isInteger(r.revision)||r.revision<1||typeof r.enabled!=='boolean'||!Number.isInteger(r.interval_seconds)||r.interval_seconds<300||r.interval_seconds>2592000||!Number.isInteger(r.attempts)||r.attempts<0||[r.active_backup_id,r.last_queued_backup_id,r.last_abandoned_backup_id].some(x=>x!==null&&!hex(x)))invalid();
      return {...c,revision:r.revision,profileId:r.profile_id,enabled:r.enabled,intervalSeconds:r.interval_seconds,nextRunAt:time(r.next_run_at),activeBackupId:r.active_backup_id,lastQueuedBackupId:r.last_queued_backup_id,lastQueuedAt:r.last_queued_at===null?null:time(r.last_queued_at),lastAbandonedBackupId:r.last_abandoned_backup_id,attempts:r.attempts,leaseUntil:r.lease_until===null?null:time(r.lease_until),restoreVerified:false};
    }
  });
}
