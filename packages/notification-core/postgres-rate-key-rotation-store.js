const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function validate(c){if(!c||typeof c.applicationId!=='string'||!c.applicationId||c.applicationId.length>256||/[^\x21-\x7e]/.test(c.applicationId)||!hex(c.sourceTag)||!hex(c.targetTag)||c.sourceTag===c.targetTag)throw new TypeError('Invalid rate key rotation scope');}
export function createPostgresRateKeyRotationStore(pool){
  if(typeof pool?.connect!=='function')throw new TypeError('Expected PostgreSQL pool');
  async function tx(c,fn){
    validate(c);const db=await pool.connect();try{
      await db.query('BEGIN');
      const m=(await db.query('SELECT active_tag FROM shared_notification_rate_keys WHERE application_id=$1 FOR UPDATE',[c.applicationId])).rows[0];
      const out=await fn(db,c.applicationId,m);await db.query('COMMIT');return out;
    }catch(e){try{await db.query('ROLLBACK');}catch{}throw e;}finally{db.release();}
  }
  function state(m,c){if(!m)return 'unregistered';if(m.active_tag===c.sourceTag)return 'source';if(m.active_tag===c.targetTag)return 'target';throw new Error('Rate key campaign mismatch');}
  async function counts(db,app){
    const r=(await db.query("SELECT (SELECT count(*) FROM shared_notification_jobs WHERE application_id=$1 AND status IN ('queued','retry','processing')) AS pending,(SELECT count(*) FROM shared_notification_rate_limits WHERE application_id=$1 AND next_allowed_at_ms>floor(extract(epoch from clock_timestamp())*1000)::bigint) AS active_buckets",[app])).rows[0];
    const pendingJobs=Number(r.pending),activeBuckets=Number(r.active_buckets);
    if(![pendingJobs,activeBuckets].every(n=>Number.isSafeInteger(n)&&n>=0))throw new Error('Invalid rate rotation count');
    return {pendingJobs,activeBuckets};
  }
  return {
    async status(c){return tx(c,async(db,app,m)=>({state:state(m,c),...await counts(db,app)}));},
    async switchKey(c){return tx(c,async(db,app,m)=>{
      const s=state(m,c);if(s==='target')throw new Error('Rate key campaign mismatch');
      const r=await counts(db,app);
      if(r.pendingJobs)throw new Error('Rate key pending jobs remain');
      if(r.activeBuckets)throw new Error('Rate key active buckets remain');
      if(m)await db.query('UPDATE shared_notification_rate_keys SET active_tag=$2 WHERE application_id=$1',[app,c.targetTag]);
      else await db.query('INSERT INTO shared_notification_rate_keys(application_id,active_tag) VALUES($1,$2)',[app,c.targetTag]);
      return {state:'target',pendingJobs:0,activeBuckets:0};
    });}
  };
}
