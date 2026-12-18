import {createHash,randomBytes} from 'node:crypto';
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=(v,max)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
const integer=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max;
const check=v=>{if(!v)throw Error('Invalid passport delivery job');};
const hash=b=>createHash('sha256').update(b).digest('hex');
function scope(v,exact=true){
  check(id(v?.applicationId,256)&&id(v.environment,128)&&(!exact||hex(v.backupId)));
  return exact?{applicationId:v.applicationId,environment:v.environment,backupId:v.backupId}:{applicationId:v.applicationId,environment:v.environment};
}
function targets(v,allowEmpty=false){
  check(Array.isArray(v)&&v.length>=(allowEmpty?0:1)&&v.length<=32&&new Set(v).size===v.length&&v.every(t=>typeof t==='string'&&/^[a-z][a-z0-9_-]{0,63}$/.test(t)));
  return [...v];
}
const same=(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i]);
const where='application_id=$1 AND environment=$2 AND backup_id=$3';
const args=c=>[c.applicationId,c.environment,c.backupId];
const base=c=>[c.applicationId,c.environment];
const fields='manifest_id,passport_digest,targets,verified_targets,state,attempts,max_attempts,total_attempts,next_attempt_at,lease_until,octet_length(passport_bytes) AS passport_size';
function metadata(c,r){
  const all=targets(r.targets),verified=targets(r.verified_targets,true);
  check(hex(r.manifest_id)&&hex(r.passport_digest)&&integer(r.passport_size,35,16384)&&same(verified,all.slice(0,verified.length))&&
    ['pending','leased','completed','blocked'].includes(r.state)&&(r.state==='completed')===(verified.length===all.length)&&
    integer(r.attempts,0,100)&&integer(r.max_attempts,1,100)&&r.attempts<=r.max_attempts&&integer(r.total_attempts,0,2147483647));
  return {...c,manifestId:r.manifest_id,digest:r.passport_digest,size:r.passport_size,targets:all,verifiedTargets:verified,state:r.state,attempts:r.attempts,maxAttempts:r.max_attempts,totalAttempts:r.total_attempts,nextAttemptAt:r.next_attempt_at,leaseUntil:r.lease_until,restoreVerified:false};
}
function validBytes(b){check(Buffer.isBuffer(b)&&b.length>=35&&b.length<=16384);return Buffer.from(b);}
function matches(decoded,record){
  const r=record.result,p=record.pin.reference;
  check(decoded?.reference?.objectId===p.objectId&&decoded.reference.size===p.size&&decoded.reference.keyId===p.keyId&&
    decoded.chunkCount===r.chunkCount&&decoded.totalBytes===r.totalBytes&&same(targets(decoded.completeTargets),targets(r.completeTargets)));
}
export function createPostgresPassportJobs({pool,catalog,passport,authorize}={}){
  check(typeof pool?.connect==='function'&&typeof pool?.query==='function'&&typeof catalog?.read==='function'&&typeof passport?.seal==='function'&&typeof passport?.open==='function'&&typeof authorize==='function');
  async function gate(c,actor,action){if(await authorize({...c,actor,action})!==true)throw Error('Passport delivery job denied');}
  async function read(c,db=pool,bytes=false){
    return (await db.query('SELECT '+fields+(bytes?',passport_bytes':'')+' FROM shared_backup_passport_jobs WHERE '+where,args(c))).rows[0];
  }
  async function enqueue(v={}){
    const c=scope(v),actor=v.actor,all=targets(v.targets),max=v.maxAttempts??10;
    check(integer(max,1,100)&&['new','adopt'].includes(v.mode));
    // Adoption imports the exact already published bytes; new is only for a
    // trusted never-published snapshot. Never seal again after pinning.
    const supplied=v.mode==='adopt'?validBytes(v.passportBytes):null;
    check(v.mode==='adopt'||v.passportBytes===undefined);
    await gate(c,actor,'backup_passport_job_enqueue');
    const db=await pool.connect();let begun=false,discard=true;
    try{
      await db.query('BEGIN');begun=true;
      const lock=JSON.stringify(['backup-retention',...base(c)]);
      if((await db.query('SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS ok',[lock])).rows[0].ok!==true)throw Error('Passport enqueue busy');
      const delivery=(await db.query("SELECT manifest_id FROM shared_backup_delivery_jobs WHERE "+where+" AND state='completed'",args(c))).rows[0];
      const retired=await db.query('SELECT 1 FROM shared_backup_retention WHERE '+where,args(c));
      check(hex(delivery?.manifest_id)&&retired.rowCount===0);
      const record=await catalog.read({...c,actor});
      check(record?.state==='recorded'&&record.result?.allVerified===true&&record.pin?.reference?.objectId===delivery.manifest_id);
      const old=await read(c,db,true);
      if(old){
        const m=metadata(c,old),bytes=validBytes(old.passport_bytes);
        check(m.manifestId===delivery.manifest_id&&same(m.targets,all)&&m.maxAttempts===max&&hash(bytes)===m.digest&&(!supplied||supplied.equals(bytes)));
        matches(await passport.open({...c,actor,bytes}),record);
        await gate(c,actor,'backup_passport_job_enqueue');
        await db.query('COMMIT');begun=false;discard=false;return {status:'exists',...m};
      }
      const bytes=supplied??validBytes(await passport.seal({...c,actor,record}));
      matches(await passport.open({...c,actor,bytes}),record);
      const digest=hash(bytes);
      await gate(c,actor,'backup_passport_job_enqueue');
      const inserted=await db.query('INSERT INTO shared_backup_passport_jobs(application_id,environment,backup_id,manifest_id,passport_digest,passport_bytes,targets,max_attempts) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[...args(c),delivery.manifest_id,digest,bytes,all,max]);
      check(inserted.rowCount===1);
      await db.query('COMMIT');begun=false;discard=false;return {status:'queued',backupId:c.backupId,digest,manifestId:delivery.manifest_id};
    }finally{
      try{if(begun){await db.query('ROLLBACK');discard=false;}}finally{db.release(discard);}
    }
  }
  return Object.freeze({
    enqueue,
    // Reconcile completion-to-enqueue crashes. Enable only after adopting
    // legacy manually published passports, for the trusted configured roster.
    async enqueueNext(v={}){
      const c=scope(v,false),actor=v.actor,all=targets(v.targets),max=v.maxAttempts??10;
      check(v.mode==='new'&&integer(max,1,100));await gate(c,actor,'backup_passport_job_reconcile');
      const r=(await pool.query("SELECT j.backup_id FROM shared_backup_delivery_jobs j WHERE j.application_id=$1 AND j.environment=$2 AND j.state='completed' AND NOT EXISTS(SELECT 1 FROM shared_backup_passport_jobs p WHERE p.application_id=j.application_id AND p.environment=j.environment AND p.backup_id=j.backup_id) AND NOT EXISTS(SELECT 1 FROM shared_backup_retention t WHERE t.application_id=j.application_id AND t.environment=j.environment AND t.backup_id=j.backup_id) ORDER BY j.backup_id LIMIT 1",base(c))).rows[0];
      await gate(c,actor,'backup_passport_job_reconcile');
      if(!r)return {status:'idle'};
      check(hex(r.backup_id));return enqueue({...c,actor,backupId:r.backup_id,targets:all,maxAttempts:max,mode:'new'});
    },
    async claim(v={}){
      const c=scope(v,false),actor=v.actor,seconds=v.leaseSeconds??300;
      check(integer(seconds,5,3600));await gate(c,actor,'backup_passport_job_claim');
      // Bounded dead-letter transition for a crashed final attempt.
      await pool.query("WITH expired AS (SELECT application_id,environment,backup_id FROM shared_backup_passport_jobs WHERE application_id=$1 AND environment=$2 AND state='leased' AND lease_until<=clock_timestamp() AND attempts>=max_attempts ORDER BY next_attempt_at,backup_id LIMIT 1 FOR UPDATE SKIP LOCKED) UPDATE shared_backup_passport_jobs p SET state='blocked',lease_token=NULL,lease_until=NULL FROM expired e WHERE p.application_id=e.application_id AND p.environment=e.environment AND p.backup_id=e.backup_id",base(c));
      const token=randomBytes(32).toString('hex');
      const sql="WITH candidate AS (SELECT p.application_id,p.environment,p.backup_id FROM shared_backup_passport_jobs p WHERE p.application_id=$1 AND p.environment=$2 AND p.attempts<p.max_attempts AND ((p.state='pending' AND p.next_attempt_at<=clock_timestamp()) OR (p.state='leased' AND p.lease_until<=clock_timestamp())) AND NOT EXISTS(SELECT 1 FROM shared_backup_retention t WHERE t.application_id=p.application_id AND t.environment=p.environment AND t.backup_id=p.backup_id) ORDER BY p.next_attempt_at,p.backup_id LIMIT 1 FOR UPDATE SKIP LOCKED) UPDATE shared_backup_passport_jobs p SET state='leased',lease_token=$3,lease_until=clock_timestamp()+($4::integer*interval '1 second'),attempts=p.attempts+1,total_attempts=LEAST(p.total_attempts::bigint+1,2147483647)::integer FROM candidate q WHERE p.application_id=q.application_id AND p.environment=q.environment AND p.backup_id=q.backup_id RETURNING p.*,octet_length(p.passport_bytes) AS passport_size";
      const r=(await pool.query(sql,[...base(c),token,seconds])).rows[0];
      await gate(c,actor,'backup_passport_job_claim');if(!r)return null;
      const exact=scope({...c,backupId:r.backup_id}),m=metadata(exact,r),bytes=validBytes(r.passport_bytes);
      await gate(exact,actor,'backup_passport_job_claim');
      check(hash(bytes)===m.digest&&m.state==='leased');
      const decoded=await passport.open({...exact,actor,bytes:Buffer.from(bytes)});
      check(decoded.reference.objectId===m.manifestId);
      return {...m,bytes,leaseToken:token,target:m.targets[m.verifiedTargets.length]};
    },
    async active(v={}){
      const c=scope(v);check(hex(v.leaseToken));await gate(c,v.actor,'backup_passport_job_active');
      const ok=(await pool.query("SELECT 1 FROM shared_backup_passport_jobs WHERE "+where+" AND state='leased' AND lease_token=$4 AND lease_until>clock_timestamp()",[...args(c),v.leaseToken])).rowCount===1;
      await gate(c,v.actor,'backup_passport_job_active');return ok;
    },
    async settle(v={}){
      const c=scope(v),actor=v.actor,target=targets([v.target])[0],delay=v.retryDelaySeconds??60;
      check(hex(v.leaseToken)&&integer(delay,1,86400));await gate(c,actor,'backup_passport_job_settle');
      const r=(await pool.query('SELECT '+fields+' FROM shared_backup_passport_jobs WHERE '+where+" AND state='leased' AND lease_token=$4 AND lease_until>clock_timestamp()",[...args(c),v.leaseToken])).rows[0];if(!r)return false;
      const m=metadata(c,r);check(target===m.targets[m.verifiedTargets.length]);
      const proof=v.result,verified=proof!==null&&proof!==undefined;
      if(verified)check(proof.digest===m.digest&&proof.size===m.size&&proof.allVerified===true&&Array.isArray(proof.results)&&proof.results.length===1&&proof.results[0]?.target===target&&proof.results[0].status==='verified'&&same(targets(proof.verifiedTargets),[target]));
      await gate(c,actor,'backup_passport_job_settle');
      const sql="UPDATE shared_backup_passport_jobs SET verified_targets=CASE WHEN $6 THEN array_append(verified_targets,$5) ELSE verified_targets END,state=CASE WHEN $6 AND cardinality(verified_targets)+1=cardinality(targets) THEN 'completed' WHEN NOT $6 AND attempts>=max_attempts THEN 'blocked' ELSE 'pending' END,attempts=CASE WHEN $6 THEN 0 ELSE attempts END,lease_token=NULL,lease_until=NULL,next_attempt_at=clock_timestamp()+($7::integer*interval '1 second') WHERE "+where+" AND state='leased' AND lease_token=$4 AND lease_until>clock_timestamp() AND targets[cardinality(verified_targets)+1]=$5 AND passport_digest=$8 RETURNING state";
      const updated=(await pool.query(sql,[...args(c),v.leaseToken,target,verified,verified?0:delay,m.digest])).rows[0];return updated?.state??false;
    },
    async requeue(v={}){
      const c=scope(v);await gate(c,v.actor,'backup_passport_job_requeue');
      return (await pool.query("UPDATE shared_backup_passport_jobs p SET state='pending',attempts=0,next_attempt_at=clock_timestamp() WHERE "+where+" AND state='blocked' AND NOT EXISTS(SELECT 1 FROM shared_backup_retention t WHERE t.application_id=p.application_id AND t.environment=p.environment AND t.backup_id=p.backup_id)",args(c))).rowCount===1;
    },
    async read(v={}){
      const c=scope(v);await gate(c,v.actor,'backup_passport_job_read');const row=await read(c);await gate(c,v.actor,'backup_passport_job_read');return row?metadata(c,row):null;
    },
    async list(v={}){
      const c=scope(v,false),actor=v.actor,state=v.state??null,after=v.after??null,limit=v.limit??25;
      check((state===null||['pending','leased','completed','blocked'].includes(state))&&(after===null||hex(after))&&integer(limit,1,100));
      await gate(c,actor,'backup_passport_job_list');
      const {rows}=await pool.query('SELECT backup_id,'+fields+' FROM shared_backup_passport_jobs WHERE application_id=$1 AND environment=$2 AND ($3::varchar IS NULL OR state=$3) AND ($4::varchar IS NULL OR backup_id>$4) ORDER BY backup_id LIMIT $5',[...base(c),state,after,limit+1]);
      await gate(c,actor,'backup_passport_job_list');
      const items=rows.slice(0,limit).map(r=>metadata(scope({...c,backupId:r.backup_id}),r));
      return {items,nextAfter:rows.length>limit?items.at(-1).backupId:null};
    },
    async isComplete(v={}){
      const c=scope(v);check(hex(v.manifestId));await gate(c,v.actor,'backup_passport_job_read');
      const row=await read(c);await gate(c,v.actor,'backup_passport_job_read');
      if(!row)return false;const m=metadata(c,row);return m.state==='completed'&&m.manifestId===v.manifestId;
    }
  });
}
