async function rateGuard(db,c){
  const m=(await db.query('SELECT active_tag FROM shared_notification_rate_keys WHERE application_id=$1 FOR SHARE',[c.applicationId])).rows[0];
  if(m&&m.active_tag!==c.rateKeyTag)throw new Error('Notification rate key mismatch');
}
async function ownerGuard(db,c){
  const m=(await db.query('SELECT state,target_tag FROM shared_notification_owner_rotations WHERE application_id=$1 FOR SHARE',[c.applicationId])).rows[0];
  if(m&&(m.state!=='done'||m.target_tag!==c.ownerKeyTag))throw new Error('Notification owner migration blocked or key mismatch');
}
import {randomBytes} from 'node:crypto';
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=v=>typeof v==='string'&&v.length>0&&v.length<=256&&!/[^\x21-\x7e]/.test(v);
const channels=new Set(['email','phone','telegram','max','webpush']),kinds=new Set(['password_changed','reminder','system']);
export function createPostgresNotificationQueueStore(pool){
  if(!pool||typeof pool.connect!=='function')throw new TypeError('Invalid PostgreSQL notification queue pool');
  async function tx(fn){const db=await pool.connect();try{await db.query('BEGIN');const r=await fn(db);await db.query('COMMIT');return r;}catch(e){try{await db.query('ROLLBACK');}catch{}throw e;}finally{db.release();}}
  async function clock(db){return Number((await db.query('SELECT floor(extract(epoch from clock_timestamp())*1000)::bigint AS t')).rows[0].t);}
  return {
    async enqueue(c){
      if(!id(c.applicationId)||!hex(c.jobId)||!hex(c.idempotencyDigest)||(c.ownerDigest!==null&&c.ownerDigest!==undefined&&!hex(c.ownerDigest))||!channels.has(c.channel)||!kinds.has(c.kind)||!hex(c.rateKey)||
        !Number.isInteger(c.minIntervalMs)||c.minIntervalMs<0||c.minIntervalMs>60000||!Number.isInteger(c.maxAttempts)||c.maxAttempts<1||c.maxAttempts>10||!c.envelope)throw new TypeError('Invalid notification queue job');
      return tx(async db=>{
        await ownerGuard(db,c);
        await rateGuard(db,c);
        // Exclusive app-local configuration lock serializes transition-aware enqueues.
        const m=(await db.query('SELECT active_tag,previous_tag FROM shared_notification_idempotency_keys WHERE application_id=$1 FOR UPDATE',[c.applicationId])).rows[0];
        if(m){
          if(m.active_tag!==c.idempotencyKeyTag||m.previous_tag!==(c.previousIdempotencyKeyTag??null))throw new Error('Notification idempotency key mismatch');
          if(m.previous_tag!==null){
            if(!hex(c.previousIdempotencyDigest)||c.previousIdempotencyDigest===c.idempotencyDigest)throw new Error('Invalid previous idempotency digest');
            const matches=(await db.query('SELECT job_id,status FROM shared_notification_jobs WHERE application_id=$1 AND idempotency_digest IN ($2,$3) LIMIT 2',[c.applicationId,c.idempotencyDigest,c.previousIdempotencyDigest])).rows;
            if(matches.length>1)throw new Error('Notification idempotency indexes disagree');
            if(matches.length===1)return {queued:true,duplicate:true,jobId:matches[0].job_id,status:matches[0].status};
          }else if(c.previousIdempotencyDigest!=null)throw new Error('Unexpected previous idempotency digest');
        }else if(c.previousIdempotencyKeyTag!=null||c.previousIdempotencyDigest!=null)throw new Error('Notification idempotency transition not configured');
        const now=await clock(db);
        const inserted=await db.query("INSERT INTO shared_notification_jobs(application_id,job_id,idempotency_digest,owner_digest,channel,kind,rate_key,min_interval_ms,payload_envelope,status,attempts,max_attempts,available_at_ms,created_at_ms,updated_at_ms,idempotency_key_tag) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'queued',0,$10,$11,$11,$11,$12) ON CONFLICT(application_id,idempotency_digest) DO NOTHING RETURNING job_id,status",
          [c.applicationId,c.jobId,c.idempotencyDigest,c.ownerDigest??null,c.channel,c.kind,c.rateKey,c.minIntervalMs,c.envelope,c.maxAttempts,now,c.idempotencyKeyTag??null]);
        if(inserted.rowCount===1)return {queued:true,duplicate:false,jobId:inserted.rows[0].job_id,status:inserted.rows[0].status};
        const old=(await db.query('SELECT job_id,status FROM shared_notification_jobs WHERE application_id=$1 AND idempotency_digest=$2',[c.applicationId,c.idempotencyDigest])).rows[0];
        if(!old)throw Error('Notification idempotency conflict');
        return {queued:true,duplicate:true,jobId:old.job_id,status:old.status};
      });
    },
    async claim(c){
      if(!id(c.applicationId)||!Number.isInteger(c.leaseSeconds)||c.leaseSeconds<10||c.leaseSeconds>300)throw new TypeError('Invalid notification claim');
      return tx(async db=>{
        await ownerGuard(db,c);
        await rateGuard(db,c);
        const now=await clock(db);
        await db.query("UPDATE shared_notification_jobs SET status='failed',lease_token=NULL,lease_until_ms=NULL,last_error_code='lease_expired',updated_at_ms=$2 WHERE application_id=$1 AND status='processing' AND lease_until_ms<=$2 AND attempts>=max_attempts",[c.applicationId,now]);
        for(let scan=0;scan<25;scan++){
          const row=(await db.query("SELECT job_id,rate_key,min_interval_ms,payload_envelope,attempts,status FROM shared_notification_jobs WHERE application_id=$1 AND attempts<max_attempts AND available_at_ms<=$2 AND (status IN ('queued','retry') OR (status='processing' AND lease_until_ms<=$2)) ORDER BY available_at_ms,created_at_ms,job_id LIMIT 1 FOR UPDATE SKIP LOCKED",[c.applicationId,now])).rows[0];
          if(!row)return null;
          await db.query('INSERT INTO shared_notification_rate_limits(application_id,rate_key,next_allowed_at_ms) VALUES($1,$2,0) ON CONFLICT DO NOTHING',[c.applicationId,row.rate_key]);
          const rate=(await db.query('SELECT next_allowed_at_ms FROM shared_notification_rate_limits WHERE application_id=$1 AND rate_key=$2 FOR UPDATE',[c.applicationId,row.rate_key])).rows[0];
          const next=Number(rate.next_allowed_at_ms);
          if(next>now){
            await db.query("UPDATE shared_notification_jobs SET status=CASE WHEN status='processing' THEN 'retry' ELSE status END,available_at_ms=$3,lease_token=NULL,lease_until_ms=NULL,updated_at_ms=$2 WHERE application_id=$1 AND job_id=$4",[c.applicationId,now,next,row.job_id]);
            continue;
          }
          const token=randomBytes(32).toString('hex');
          await db.query('UPDATE shared_notification_rate_limits SET next_allowed_at_ms=$3 WHERE application_id=$1 AND rate_key=$2',[c.applicationId,row.rate_key,now+row.min_interval_ms]);
          const claimed=(await db.query("UPDATE shared_notification_jobs SET status='processing',attempts=attempts+1,lease_token=$3,lease_until_ms=$4,updated_at_ms=$5 WHERE application_id=$1 AND job_id=$2 RETURNING job_id,payload_envelope,attempts,lease_token,owner_digest",[c.applicationId,row.job_id,token,now+c.leaseSeconds*1000,now])).rows[0];
          return claimed?{jobId:claimed.job_id,envelope:claimed.payload_envelope,attempts:claimed.attempts,leaseToken:claimed.lease_token,ownerDigest:claimed.owner_digest}:null;
        }
        return null;
      });
    },
    async acknowledge(c){
      const r=await pool.query("UPDATE shared_notification_jobs SET status='sent',sent_at_ms=floor(extract(epoch from clock_timestamp())*1000)::bigint,lease_token=NULL,lease_until_ms=NULL,last_error_code=NULL,updated_at_ms=floor(extract(epoch from clock_timestamp())*1000)::bigint WHERE application_id=$1 AND job_id=$2 AND status='processing' AND lease_token=$3",[c.applicationId,c.jobId,c.leaseToken]);
      return r.rowCount===1;
    },
    async retry(c){
      const r=await pool.query("UPDATE shared_notification_jobs SET status=CASE WHEN attempts<max_attempts THEN 'retry' ELSE 'failed' END,available_at_ms=CASE WHEN attempts<max_attempts THEN floor(extract(epoch from clock_timestamp())*1000)::bigint+$4*1000 ELSE available_at_ms END,lease_token=NULL,lease_until_ms=NULL,last_error_code=$5,updated_at_ms=floor(extract(epoch from clock_timestamp())*1000)::bigint WHERE application_id=$1 AND job_id=$2 AND status='processing' AND lease_token=$3",[c.applicationId,c.jobId,c.leaseToken,c.delaySeconds,c.errorCode]);
      return r.rowCount===1;
    },
    async listHistory(c){
      if(!id(c.applicationId)||!hex(c.ownerDigest)||!Number.isInteger(c.limit)||c.limit<1||c.limit>101||
        (c.beforeCreatedAtMs!==undefined&&(!Number.isSafeInteger(c.beforeCreatedAtMs)||c.beforeCreatedAtMs<0||!hex(c.beforeJobId))))throw new TypeError('Invalid notification history query');
      const args=[c.applicationId,c.ownerDigest];let before='';
      if(c.beforeCreatedAtMs!==undefined){args.push(c.beforeCreatedAtMs,c.beforeJobId);before=' AND (created_at_ms<$3 OR (created_at_ms=$3 AND job_id<$4))';}
      return tx(async db=>{
      await ownerGuard(db,c);
      const r=await db.query(`SELECT job_id,channel,kind,status,attempts,max_attempts,last_error_code,created_at_ms,updated_at_ms,sent_at_ms FROM shared_notification_jobs WHERE application_id=$1 AND owner_digest=$2${before} ORDER BY created_at_ms DESC,job_id DESC LIMIT ${c.limit}`,args);
      return r.rows;
      });
    },
    async pruneHistory(c){
      if(!id(c.applicationId)||!Number.isSafeInteger(c.beforeMs)||c.beforeMs<=0||!Number.isInteger(c.limit)||c.limit<1||c.limit>5000)throw new TypeError('Invalid notification history retention request');
      return tx(async db=>{
        await ownerGuard(db,c);
        const now=await clock(db);if(c.beforeMs>now)throw new TypeError('Notification history cutoff is in the future');
        const r=await db.query(`WITH doomed AS (
          SELECT job_id FROM shared_notification_jobs WHERE application_id=$1 AND status IN ('sent','failed') AND updated_at_ms<$2 AND NOT EXISTS (SELECT 1 FROM shared_notification_holds h WHERE h.application_id=shared_notification_jobs.application_id AND h.job_id=shared_notification_jobs.job_id)
          ORDER BY updated_at_ms,job_id LIMIT $3 FOR UPDATE SKIP LOCKED
        ) DELETE FROM shared_notification_jobs j USING doomed d WHERE j.application_id=$1 AND j.job_id=d.job_id`,[c.applicationId,c.beforeMs,c.limit]);
        return r.rowCount;
      });
    },
    async fail(c){
      const r=await pool.query("UPDATE shared_notification_jobs SET status='failed',lease_token=NULL,lease_until_ms=NULL,last_error_code=$4,updated_at_ms=floor(extract(epoch from clock_timestamp())*1000)::bigint WHERE application_id=$1 AND job_id=$2 AND status='processing' AND lease_token=$3",[c.applicationId,c.jobId,c.leaseToken,c.errorCode]);
      return r.rowCount===1;
    }
  };
}
