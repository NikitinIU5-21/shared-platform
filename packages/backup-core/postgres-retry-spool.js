import {createHash,randomBytes} from 'node:crypto';
import {MAX_BACKUP_CHUNK_BYTES} from './index.js';
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=(v,max)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
const targetId=v=>typeof v==='string'&&/^[a-z][a-z0-9_-]{0,63}$/.test(v);
const hash=v=>createHash('sha256').update(v).digest('hex');
const invalid=()=>{throw Error('Invalid retry spool input');};
function scope(v){
  if(!id(v?.applicationId,256)||!id(v.environment,128)||!hex(v.backupId)||!targetId(v.target))invalid();
  return {applicationId:v.applicationId,environment:v.environment,backupId:v.backupId,target:v.target};
}
function chunk(v){
  if(!hex(v.streamId)||v.streamId==='0'.repeat(64)||v.streamId==='f'.repeat(64)||!Number.isInteger(v.index)||v.index<0||v.index>4294967295||!id(v.keyId,128)||!hex(v.objectId)||!Number.isInteger(v.size)||v.size<35||v.size>MAX_BACKUP_CHUNK_BYTES)invalid();
  return {streamId:v.streamId,index:v.index,keyId:v.keyId,objectId:v.objectId,size:v.size};
}
function jobId(c,p){return hash(JSON.stringify(['shared-platform-backup-retry',1,c.applicationId,c.environment,c.backupId,c.target,p.streamId,p.index]));}
function validateBytes(codec,c,p,bytes){
  if(!Buffer.isBuffer(bytes)||bytes.length!==p.size||hash(bytes)!==p.objectId)invalid();
  const plain=codec.decrypt({...c,streamId:p.streamId,index:p.index,expectedKeyId:p.keyId,bytes});
  plain.fill(0);
}
export function createPostgresBackupRetrySpool({pool,chunkCodec,authorize}={}){
  if(typeof pool?.query!=='function'||typeof chunkCodec?.decrypt!=='function'||typeof authorize!=='function')invalid();
  const args=c=>[c.applicationId,c.environment,c.backupId,c.target];
  const where='application_id=$1 AND environment=$2 AND backup_id=$3 AND target=$4';
  async function gate(c,actor,action){if(await authorize({...c,actor,action})!==true)throw Error('Backup retry spool denied');}
  return Object.freeze({
    async enqueue(v={}){
      const c=scope(v),p=chunk(v),job=jobId(c,p);
      if(!Buffer.isBuffer(v.bytes)||v.bytes.length!==p.size)invalid();
      const bytes=Buffer.from(v.bytes);
      await gate(c,v.actor,'backup_retry_enqueue');validateBytes(chunkCodec,c,p,bytes);
      await gate(c,v.actor,'backup_retry_enqueue');
      const result=await pool.query("INSERT INTO shared_backup_retry_spool(job_id,application_id,environment,backup_id,target,stream_id,chunk_index,object_id,key_id,size,ciphertext) VALUES($5,$1,$2,$3,$4,$6,$7,$8,$9,$10,$11) ON CONFLICT DO NOTHING",[...args(c),job,p.streamId,p.index,p.objectId,p.keyId,p.size,bytes]);
      if(result.rowCount===1)return {jobId:job,status:'queued'};
      const old=(await pool.query('SELECT object_id,key_id,size,stream_id,chunk_index FROM shared_backup_retry_spool WHERE '+where+' AND job_id=$5',[...args(c),job])).rows[0];
      if(!old||old.object_id!==p.objectId||old.key_id!==p.keyId||old.size!==p.size||old.stream_id!==p.streamId||Number(old.chunk_index)!==p.index)throw Error('Backup retry ciphertext conflict');
      await gate(c,v.actor,'backup_retry_enqueue');
      return {jobId:job,status:'exists'};
    },
    async claim(v={}){
      const c=scope(v),seconds=v.leaseSeconds??60;
      if(!Number.isInteger(seconds)||seconds<5||seconds>3600)invalid();
      await gate(c,v.actor,'backup_retry_claim');
      const token=randomBytes(32).toString('hex');
      const sql="WITH candidate AS (SELECT job_id FROM shared_backup_retry_spool WHERE "+where+" AND ((state='pending' AND next_attempt_at<=clock_timestamp()) OR (state='leased' AND lease_until<=clock_timestamp())) ORDER BY next_attempt_at,job_id FOR UPDATE SKIP LOCKED LIMIT 1) UPDATE shared_backup_retry_spool s SET state='leased',lease_token=$5,lease_until=clock_timestamp()+($6::integer*interval '1 second'),attempts=LEAST(s.attempts::bigint+1,2147483647)::integer FROM candidate WHERE s.job_id=candidate.job_id RETURNING s.job_id,s.stream_id,s.chunk_index,s.object_id,s.key_id,s.size,s.ciphertext,s.attempts";
      const r=(await pool.query(sql,[...args(c),token,seconds])).rows[0];
      await gate(c,v.actor,'backup_retry_claim');if(!r)return null;
      const p=chunk({streamId:r.stream_id,index:Number(r.chunk_index),objectId:r.object_id,keyId:r.key_id,size:r.size});
      if(r.job_id!==jobId(c,p))invalid();
      validateBytes(chunkCodec,c,p,r.ciphertext);
      await gate(c,v.actor,'backup_retry_claim');
      return {...c,...p,jobId:r.job_id,leaseToken:token,attempts:r.attempts,bytes:r.ciphertext};
    },
    async settle(v={}){
      const c=scope(v),success=v.verified,delay=v.retryDelaySeconds??60;
      if(!hex(v.jobId)||!hex(v.leaseToken)||typeof success!=='boolean'||!Number.isInteger(delay)||delay<1||delay>3600)invalid();
      // Trusted delivery worker only; verified=true requires verified router readback.
      await gate(c,v.actor,'backup_retry_settle');
      const sql="UPDATE shared_backup_retry_spool SET state=$7,lease_token=NULL,lease_until=NULL,next_attempt_at=clock_timestamp()+($8::integer*interval '1 second') WHERE "+where+" AND job_id=$5 AND lease_token=$6 AND state='leased' AND lease_until>clock_timestamp()";
      return (await pool.query(sql,[...args(c),v.jobId,v.leaseToken,success?'verified':'pending',success?0:delay])).rowCount===1;
    }
  });
}
