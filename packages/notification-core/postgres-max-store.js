import {createHmac,timingSafeEqual} from 'node:crypto';
import {encryptBytes,decryptBytes} from '@nikitiniu5-21/security-core';
const validId=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[^\x21-\x7e]/.test(v);
const validUser=v=>typeof v==='string'&&/^[1-9][0-9]{0,15}$/.test(v)&&!/[^0-9]/.test(v)&&Number(v)<=4503599627370495;
const hex=v=>typeof v==='string'&&v.length===64&&!/[^a-f0-9]/.test(v);
export function createPostgresMaxStore(pool,{applicationId,botId,activeKeyId,getEncryptionKey,lookupKey}){
  if(!pool||typeof pool.connect!=='function'||!validId(applicationId)||!validUser(botId)||!validId(activeKeyId)||activeKeyId.length>128||typeof getEncryptionKey!=='function'||!Buffer.isBuffer(lookupKey)||lookupKey.length!==32)throw new TypeError('Invalid MAX store configuration');
  const scope=c=>c?.applicationId===applicationId&&c.botId===botId;
  const args=s=>[applicationId,botId,s];
  const context=(s,a)=>({applicationId,ownerId:s,objectId:'max:'+botId+':'+a});
  const digest=v=>createHmac('sha256',lookupKey).update(['max-user-v1',applicationId,botId,v].join('\0')).digest('hex');
  const lookupTag=createHmac('sha256',lookupKey).update(['bot-lookup-rotation-v1',applicationId,'max',botId].join('\0')).digest('hex');
  async function guard(db){
    const row=(await db.query('SELECT state,target_tag FROM shared_bot_lookup_rotations WHERE application_id=$1 AND channel=$2 AND bot_id=$3 FOR SHARE',[applicationId,'max',botId])).rows[0];
    if(row&&(row.state!=='done'||row.target_tag!==lookupTag))throw new Error('Bot lookup rotation blocked or key mismatch');
  }
  async function tx(fn){const db=await pool.connect();try{await db.query('BEGIN');await guard(db);const r=await fn(db);await db.query('COMMIT');return r;}catch(e){try{await db.query('ROLLBACK');}catch{}throw e;}finally{db.release();}}
  async function active(db,s){return (await db.query('SELECT status FROM shared_auth_accounts WHERE application_id=$1 AND subject_id=$2 FOR UPDATE',[applicationId,s])).rows[0]?.status==='active';}
  async function attempt(db,s){return (await db.query('SELECT * FROM shared_max_attempts WHERE application_id=$1 AND bot_id=$2 AND subject_id=$3 FOR UPDATE',args(s))).rows[0];}
  async function binding(db,s){return (await db.query('SELECT * FROM shared_max_bindings WHERE application_id=$1 AND bot_id=$2 AND subject_id=$3 FOR UPDATE',args(s))).rows[0];}
  async function clock(db){return Number((await db.query('SELECT floor(extract(epoch from clock_timestamp()))::bigint AS t')).rows[0].t);}
  async function clear(db,s){await db.query('UPDATE shared_max_attempts SET attempts_left=0,user_digest=NULL,user_envelope=NULL,code_digest=NULL WHERE application_id=$1 AND bot_id=$2 AND subject_id=$3',args(s));}
  return {
    async begin(c){
      if(!scope(c)||!validId(c.subjectId)||!hex(c.attemptId)||!hex(c.sessionDigest)||c.ttlSeconds!==600)return null;
      return tx(async db=>{
        if(!await active(db,c.subjectId)||await binding(db,c.subjectId))return null;
        const old=await attempt(db,c.subjectId),now=await clock(db);
        if(old&&now-Number(old.issued_at)<60)return null;
        const same=old&&now-Number(old.window_started_at)<3600,count=same?Number(old.issue_count)+1:1;
        if(count>5)return null;
        await db.query('INSERT INTO shared_max_attempts(application_id,bot_id,subject_id,attempt_id,session_digest,issued_at,expires_at,window_started_at,issue_count,attempts_left) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,5) ON CONFLICT(application_id,bot_id,subject_id) DO UPDATE SET attempt_id=EXCLUDED.attempt_id,session_digest=EXCLUDED.session_digest,issued_at=EXCLUDED.issued_at,expires_at=EXCLUDED.expires_at,window_started_at=EXCLUDED.window_started_at,issue_count=EXCLUDED.issue_count,attempts_left=5,user_digest=NULL,user_envelope=NULL,code_digest=NULL',[...args(c.subjectId),c.attemptId,c.sessionDigest,now,now+600,same?Number(old.window_started_at):now,count]);
        return {expiresAt:now+600};
      });
    },
    async claim(c){
      if(!scope(c)||!hex(c.attemptId)||!hex(c.codeDigest)||!validUser(c.userId))return false;
      return tx(async db=>{
        const s=(await db.query('SELECT subject_id FROM shared_max_attempts WHERE application_id=$1 AND bot_id=$2 AND attempt_id=$3',[applicationId,botId,c.attemptId])).rows[0]?.subject_id;
        if(!s||!await active(db,s)||await binding(db,s))return false;
        const row=await attempt(db,s),now=await clock(db);
        if(!row||row.attempt_id!==c.attemptId||row.code_digest!==null||row.attempts_left<=0||now<Number(row.issued_at)||now>=Number(row.expires_at))return false;
        const d=digest(c.userId),envelope=encryptBytes(Buffer.from(c.userId),{key:getEncryptionKey(activeKeyId),keyId:activeKeyId,context:context(s,c.attemptId)});
        await db.query('UPDATE shared_max_attempts SET user_digest=$4,user_envelope=$5,code_digest=$6 WHERE application_id=$1 AND bot_id=$2 AND subject_id=$3',[...args(s),d,envelope,c.codeDigest]);
        return true;
      });
    },
    async confirm(c){
      if(!scope(c)||!validId(c.subjectId)||!hex(c.attemptId)||!hex(c.sessionDigest)||!hex(c.codeDigest))return false;
      return tx(async db=>{
        const s=c.subjectId;
        if(!await active(db,s)||await binding(db,s))return false;
        const row=await attempt(db,s),now=await clock(db);
        if(!row||row.attempt_id!==c.attemptId||row.session_digest!==c.sessionDigest||!hex(row.code_digest)||row.attempts_left<=0||now<Number(row.issued_at)||now>=Number(row.expires_at))return false;
        if(!timingSafeEqual(Buffer.from(row.code_digest),Buffer.from(c.codeDigest))){
          await db.query('UPDATE shared_max_attempts SET attempts_left=attempts_left-1 WHERE application_id=$1 AND bot_id=$2 AND subject_id=$3',args(s));return false;
        }
        let result;
        try{result=await db.query('INSERT INTO shared_max_bindings(application_id,bot_id,subject_id,attempt_id,user_digest,user_envelope,linked_at) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING',[...args(s),row.attempt_id,row.user_digest,row.user_envelope,now]);}
        catch(e){throw e;}
        await clear(db,s);return result.rowCount===1;
      });
    },
    async revokeByUserId(userId){
      if(!validUser(userId))return false;
      const userDigest=digest(userId);
      return tx(async db=>{
        const found=await db.query(
          'SELECT subject_id FROM shared_max_bindings WHERE application_id=$1 AND bot_id=$2 AND user_digest=$3 UNION SELECT subject_id FROM shared_max_attempts WHERE application_id=$1 AND bot_id=$2 AND user_digest=$3 ORDER BY subject_id',
          [applicationId,botId,userDigest]
        );
        for(const row of found.rows){
          await db.query('SELECT subject_id FROM shared_auth_accounts WHERE application_id=$1 AND subject_id=$2 FOR UPDATE',[applicationId,row.subject_id]);
        }
        await db.query('UPDATE shared_max_attempts SET attempts_left=0,user_digest=NULL,user_envelope=NULL,code_digest=NULL WHERE application_id=$1 AND bot_id=$2 AND user_digest=$3',[applicationId,botId,userDigest]);
        await db.query('DELETE FROM shared_max_bindings WHERE application_id=$1 AND bot_id=$2 AND user_digest=$3',[applicationId,botId,userDigest]);
        return true;
      });
    },
    async isDestinationActive(userId){
      if(!validUser(userId))return false;
      return tx(async db=>{
      const r=await db.query(
        'SELECT 1 FROM shared_max_bindings b JOIN shared_auth_accounts a ON a.application_id=b.application_id AND a.subject_id=b.subject_id WHERE b.application_id=$1 AND b.bot_id=$2 AND b.user_digest=$3 AND a.status=\'active\' LIMIT 1',
        [applicationId,botId,digest(userId)]
      );
      return r.rowCount===1;
      });
    },
    async getDestination(subjectId){
      if(!validId(subjectId))return null;
      return tx(async db=>{
        if(!await active(db,subjectId))return null;
        const b=await binding(db,subjectId);if(!b)return null;
        const v=decryptBytes(b.user_envelope,{key:getEncryptionKey(b.user_envelope.keyId),keyId:b.user_envelope.keyId,context:context(subjectId,b.attempt_id)}).toString('ascii');
        if(!validUser(v)||digest(v)!==b.user_digest)throw Error('Invalid binding');
        return v;
      });
    },
    async unlink(context){
      const s=context?.subjectId;
      if(context?.sessionVerified!==true||context?.reauthenticated!==true||context?.confirmed!==true||!validId(s))return false;
      return tx(async db=>{if(!await active(db,s))return false;await clear(db,s);return (await db.query('DELETE FROM shared_max_bindings WHERE application_id=$1 AND bot_id=$2 AND subject_id=$3',args(s))).rowCount===1;});
    }
  };
}
