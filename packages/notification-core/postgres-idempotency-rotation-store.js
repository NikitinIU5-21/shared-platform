const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function validate(c){if(!c||typeof c.applicationId!=='string'||!c.applicationId||c.applicationId.length>256||/[^\x21-\x7e]/.test(c.applicationId)||!hex(c.sourceTag)||!hex(c.targetTag)||c.sourceTag===c.targetTag)throw new TypeError('Invalid idempotency scope');}
export function createPostgresIdempotencyRotationStore(pool){
  if(typeof pool?.connect!=='function')throw new TypeError('Expected PostgreSQL pool');
  async function tx(c,fn){
    validate(c);const db=await pool.connect();try{
      await db.query('BEGIN');
      const m=(await db.query('SELECT active_tag,previous_tag FROM shared_notification_idempotency_keys WHERE application_id=$1 FOR UPDATE',[c.applicationId])).rows[0];
      const out=await fn(db,c.applicationId,m);await db.query('COMMIT');return out;
    }catch(e){try{await db.query('ROLLBACK');}catch{}throw e;}finally{db.release();}
  }
  async function remaining(db,app,tag){
    const n=Number((await db.query('SELECT count(*) AS n FROM shared_notification_jobs WHERE application_id=$1 AND idempotency_key_tag IS DISTINCT FROM $2',[app,tag])).rows[0].n);
    if(!Number.isSafeInteger(n)||n<0)throw new Error('Invalid idempotency count');return n;
  }
  function match(m,c){if(!m||m.active_tag!==c.targetTag||(m.previous_tag!==null&&m.previous_tag!==c.sourceTag))throw new Error('Idempotency campaign mismatch');}
  return {
    async begin(c){return tx(c,async(db,app,m)=>{
      if(m&&(m.active_tag!==c.sourceTag||m.previous_tag!==null))throw new Error('Idempotency campaign mismatch');
      // All versioned existing jobs must belong to the supplied source. Legacy NULL tags remain conservative blockers.
      if((await db.query('SELECT 1 FROM shared_notification_jobs WHERE application_id=$1 AND idempotency_key_tag IS NOT NULL AND idempotency_key_tag<>$2 LIMIT 1',[app,c.sourceTag])).rowCount)throw new Error('Unexpected idempotency job key');
      if(m)await db.query('UPDATE shared_notification_idempotency_keys SET active_tag=$2,previous_tag=$3 WHERE application_id=$1',[app,c.targetTag,c.sourceTag]);
      else await db.query('INSERT INTO shared_notification_idempotency_keys(application_id,active_tag,previous_tag) VALUES($1,$2,$3)',[app,c.targetTag,c.sourceTag]);
      return {state:'transition',remaining:await remaining(db,app,c.targetTag)};
    });},
    async status(c){return tx(c,async(db,app,m)=>{match(m,c);return {state:m.previous_tag===null?'done':'transition',remaining:await remaining(db,app,c.targetTag)};});},
    async finish(c){return tx(c,async(db,app,m)=>{
      match(m,c);if(m.previous_tag!==c.sourceTag)throw new Error('Idempotency campaign mismatch');
      if(await remaining(db,app,c.targetTag)!==0)throw new Error('Legacy idempotency jobs remain');
      await db.query('UPDATE shared_notification_idempotency_keys SET previous_tag=NULL WHERE application_id=$1',[app]);
      return {state:'done',remaining:0};
    });}
  };
}
