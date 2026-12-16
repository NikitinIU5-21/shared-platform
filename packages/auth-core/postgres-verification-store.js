import {timingSafeEqual} from 'node:crypto';
export function createPostgresVerificationStore(pool){
  if(!pool||typeof pool.connect!=='function')throw new TypeError('Expected PostgreSQL Pool');
  async function tx(fn){
    const db=await pool.connect();
    try{await db.query('BEGIN');const result=await fn(db);await db.query('COMMIT');return result;}
    catch(e){try{await db.query('ROLLBACK');}catch{}throw e;}finally{db.release();}
  }
  async function lock(db,c){
    const a=await db.query('SELECT status FROM shared_auth_accounts WHERE application_id=$1 AND subject_id=$2 FOR UPDATE',[c.applicationId,c.subjectId]);
    if(a.rows[0]?.status!=='active')return null;
    const r=(await db.query('SELECT channel,lookup_digest,contact_envelope,verified_at,created_at FROM shared_auth_contacts WHERE application_id=$1 AND contact_id=$2 AND subject_id=$3 FOR UPDATE',[c.applicationId,c.contactId,c.subjectId])).rows[0];
    return r&&r.verified_at===null&&c.channels.includes(r.channel)?r:null;
  }
  async function clock(db){return Number((await db.query('SELECT floor(extract(epoch from clock_timestamp()))::bigint AS t')).rows[0].t);}
  async function challenge(db,c){return (await db.query('SELECT * FROM shared_auth_contact_challenges WHERE application_id=$1 AND contact_id=$2 FOR UPDATE',[c.applicationId,c.contactId])).rows[0];}
  return {
    async begin(c){return tx(async db=>{
      const r=await lock(db,c);if(!r)return null;
      const prev=await challenge(db,c),now=await clock(db);
      if(prev&&now-Number(prev.issued_at)<60)return null;
      const sameWindow=prev&&now-Number(prev.window_started_at)<3600;
      const count=sameWindow?Number(prev.send_count)+1:1;
      if(count>5)return null;
      const expiresAt=now+600,start=sameWindow?Number(prev.window_started_at):now;
      await db.query('INSERT INTO shared_auth_contact_challenges(application_id,contact_id,challenge_id,lookup_digest,code_digest,issued_at,expires_at,window_started_at,send_count,attempts_left) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,5) ON CONFLICT(application_id,contact_id) DO UPDATE SET challenge_id=EXCLUDED.challenge_id,lookup_digest=EXCLUDED.lookup_digest,code_digest=EXCLUDED.code_digest,issued_at=EXCLUDED.issued_at,expires_at=EXCLUDED.expires_at,window_started_at=EXCLUDED.window_started_at,send_count=EXCLUDED.send_count,attempts_left=5',[c.applicationId,c.contactId,c.challengeId,r.lookup_digest,c.codeDigest,now,expiresAt,start,count]);
      return {channel:r.channel,envelope:r.contact_envelope,expiresAt};
    });},
    async confirm(c){return tx(async db=>{
      const r=await lock(db,c);if(!r)return false;
      const v=await challenge(db,c),now=await clock(db);
      if(!v||v.challenge_id!==c.challengeId||v.lookup_digest!==r.lookup_digest||Number(v.attempts_left)<=0||now>=Number(v.expires_at)||now<Number(v.issued_at))return false;
      const ok=timingSafeEqual(Buffer.from(v.code_digest,'ascii'),Buffer.from(c.codeDigest,'ascii'));
      await db.query('UPDATE shared_auth_contact_challenges SET attempts_left=$3 WHERE application_id=$1 AND contact_id=$2',[c.applicationId,c.contactId,ok?0:Number(v.attempts_left)-1]);
      if(!ok)return false;
      const changed=await db.query('UPDATE shared_auth_contacts SET verified_at=$4,updated_at=$4 WHERE application_id=$1 AND contact_id=$2 AND subject_id=$3 AND verified_at IS NULL',[c.applicationId,c.contactId,c.subjectId,now]);
      if(changed.rowCount!==1)throw Error('Contact verification conflict');
      return true;
    });}
  };
}
