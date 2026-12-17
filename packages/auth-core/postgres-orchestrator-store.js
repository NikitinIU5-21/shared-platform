const id=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[^\x21-\x7e]/.test(v);
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function args(c){if(!c||!id(c.applicationId)||!id(c.subjectId)||!hex(c.requestId)||!hex(c.planHash)||!Number.isInteger(c.stepCount)||c.stepCount<1||c.stepCount>32)throw new TypeError('Invalid orchestration scope');return [c.applicationId,c.subjectId,c.requestId];}
export function createPostgresOrchestratorStore(pool){
  if(typeof pool?.connect!=='function')throw new TypeError('Expected PostgreSQL pool');
  async function tx(c,fn){
    const a=args(c),db=await pool.connect();try{
      await db.query('BEGIN');
      const account=(await db.query('SELECT status FROM shared_auth_accounts WHERE application_id=$1 AND subject_id=$2 FOR UPDATE',a.slice(0,2))).rows[0];
      const req=(await db.query('SELECT request_id FROM shared_auth_deletion_requests WHERE application_id=$1 AND subject_id=$2',a.slice(0,2))).rows[0];
      if(account?.status!=='disabled'||req?.request_id!==c.requestId)throw new Error('Stale deletion orchestration request');
      const r=await fn(db,a);await db.query('COMMIT');return r;
    }catch(e){try{await db.query('ROLLBACK');}catch{}throw e;}finally{db.release();}
  }
  async function read(db,a,c){
    const r=(await db.query('SELECT plan_hash,step_count,step_index,lease_token,lease_until,retry_after,attempts FROM shared_auth_deletion_progress WHERE application_id=$1 AND subject_id=$2 AND request_id=$3 FOR UPDATE',a)).rows[0];
    if(r&&(r.plan_hash!==c.planHash||r.step_count!==c.stepCount))throw new Error('Deletion plan mismatch');
    return r;
  }
  async function now(db){return Number((await db.query('SELECT floor(extract(epoch from clock_timestamp()))::bigint AS n')).rows[0].n);}
  function report(r,t){return {status:r.step_index===r.step_count?'complete':r.lease_token&&Number(r.lease_until)>t?'busy':Number(r.retry_after)>t?'backoff':'pending',stepIndex:r.step_index,attempts:Number(r.attempts)};}
  return {
    async status(c){return tx(c,async(db,a)=>{const r=await read(db,a,c);return r?report(r,await now(db)):null;});},
    async claim(c){
      if(!hex(c.token)||!Number.isInteger(c.leaseSeconds)||c.leaseSeconds<30||c.leaseSeconds>900)throw new TypeError('Invalid orchestration lease');
      return tx(c,async(db,a)=>{
        await db.query('INSERT INTO shared_auth_deletion_progress(application_id,subject_id,request_id,plan_hash,step_count) VALUES($1,$2,$3,$4,$5) ON CONFLICT(application_id,subject_id) DO NOTHING',[...a,c.planHash,c.stepCount]);
        const r=await read(db,a,c),t=await now(db),p=report(r,t);if(p.status!=='pending')return p;
        await db.query('UPDATE shared_auth_deletion_progress SET lease_token=$4,lease_until=$5,attempts=attempts+1 WHERE application_id=$1 AND subject_id=$2 AND request_id=$3',[...a,c.token,t+c.leaseSeconds]);
        return {status:'claimed',stepIndex:r.step_index,attempts:p.attempts+1};
      });
    },
    async settle(c){
      if(!hex(c.token)||!Number.isInteger(c.stepIndex)||c.stepIndex<0||c.stepIndex>=c.stepCount||typeof c.done!=='boolean'||!Number.isInteger(c.delaySeconds)||c.delaySeconds<0||c.delaySeconds>60)throw new TypeError('Invalid orchestration settlement');
      return tx(c,async(db,a)=>{
        const r=await read(db,a,c),t=await now(db);
        if(!r||r.lease_token!==c.token||Number(r.lease_until)<=t||r.step_index!==c.stepIndex)return null;
        const next=r.step_index+(c.done?1:0);
        await db.query('UPDATE shared_auth_deletion_progress SET step_index=$4,lease_token=NULL,lease_until=0,retry_after=$5 WHERE application_id=$1 AND subject_id=$2 AND request_id=$3',[...a,next,c.done?0:t+c.delaySeconds]);
        return report({...r,step_index:next,lease_token:null,lease_until:0,retry_after:c.done?0:t+c.delaySeconds},t);
      });
    }
  };
}
