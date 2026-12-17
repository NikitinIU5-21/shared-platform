const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function args(c){
  if(!c||typeof c.applicationId!=='string'||!c.applicationId||c.applicationId.length>256||/[^\x21-\x7e]/.test(c.applicationId)||!['telegram','max'].includes(c.channel)||typeof c.botId!=='string'||!/^[1-9][0-9]{0,15}$/.test(c.botId)||Number(c.botId)>4503599627370495||!hex(c.sourceTag)||!hex(c.targetTag)||c.sourceTag===c.targetTag)throw new TypeError('Invalid bot rotation scope');
  return [c.applicationId,c.channel,c.botId];
}
function view(m){if(!m)return null;const total=Number(m.total),moved=Number(m.moved);if(!Number.isSafeInteger(total)||!Number.isSafeInteger(moved)||moved<0||moved>total)throw new Error('Invalid rotation progress');return {state:m.state,phase:m.phase,total,moved};}
export function createPostgresBotLookupRotationStore(pool){
  if(typeof pool?.connect!=='function')throw new TypeError('Expected PostgreSQL pool');
  async function tx(c,fn,begin=false){
    const a=args(c),db=await pool.connect();try{
      await db.query('BEGIN');
      const m=(await db.query('SELECT * FROM shared_bot_lookup_rotations WHERE application_id=$1 AND channel=$2 AND bot_id=$3 FOR UPDATE',a)).rows[0];
      if(!begin&&(!m||m.source_tag!==c.sourceTag||m.target_tag!==c.targetTag))throw new Error('Bot rotation campaign mismatch');
      const out=await fn(db,a,m);await db.query('COMMIT');return out;
    }catch(e){try{await db.query('ROLLBACK');}catch{}throw e;}finally{db.release();}
  }
  const fields=(c,phase)=>['shared_'+c.channel+'_'+phase,c.channel==='telegram'?'chat':'user'];
  async function count(db,c,a){
    let total=0;for(const phase of ['bindings','attempts']){
      const [table,col]=fields(c,phase);
      total+=Number((await db.query(`SELECT count(*) AS n FROM ${table} WHERE application_id=$1 AND bot_id=$2 AND ${col}_digest IS NOT NULL`,[a[0],a[2]])).rows[0].n);
    }if(!Number.isSafeInteger(total))throw new Error('Invalid rotation count');return total;
  }
  return {
    async begin(c){return tx(c,async(db,a,m)=>{
      if(m&&(m.state!=='done'||m.target_tag!==c.sourceTag||m.source_tag===c.targetTag))throw new Error('Bot rotation campaign mismatch');
      const total=await count(db,c,a);
      if(m)await db.query("UPDATE shared_bot_lookup_rotations SET source_tag=$4,target_tag=$5,state='running',phase='bindings',cursor_subject='',total=$6,moved=0 WHERE application_id=$1 AND channel=$2 AND bot_id=$3",[...a,c.sourceTag,c.targetTag,total]);
      else await db.query("INSERT INTO shared_bot_lookup_rotations(application_id,channel,bot_id,source_tag,target_tag,state,phase,total) VALUES($1,$2,$3,$4,$5,'running','bindings',$6)",[...a,c.sourceTag,c.targetTag,total]);
      return {state:'running',phase:'bindings',total,moved:0};
    },true);},
    async status(c){return tx(c,async(db,a,m)=>view(m));},
    async moveOne(c,transform){return tx(c,async(db,a,m)=>{
      if(m.state!=='running'||typeof transform!=='function')throw new Error('Bot rotation not running');
      let phase=m.phase,cursor=m.cursor_subject;
      while(phase!=='complete'){
        const [table,col]=fields(c,phase);
        const r=(await db.query(`SELECT subject_id,attempt_id,${col}_digest AS digest,${col}_envelope AS envelope FROM ${table} WHERE application_id=$1 AND bot_id=$2 AND subject_id>$3 AND ${col}_digest IS NOT NULL ORDER BY subject_id LIMIT 1 FOR UPDATE`,[a[0],a[2],cursor])).rows[0];
        if(!r){phase=phase==='bindings'?'attempts':'complete';cursor='';continue;}
        const digest=transform({subjectId:r.subject_id,attemptId:r.attempt_id,digest:r.digest,envelope:r.envelope});
        if(!hex(digest))throw new Error('Invalid target digest');
        if((await db.query(`UPDATE ${table} SET ${col}_digest=$4 WHERE application_id=$1 AND bot_id=$2 AND subject_id=$3`,[a[0],a[2],r.subject_id,digest])).rowCount!==1)throw new Error('Bot rotation write failed');
        await db.query('UPDATE shared_bot_lookup_rotations SET phase=$4,cursor_subject=$5,moved=moved+1 WHERE application_id=$1 AND channel=$2 AND bot_id=$3',[...a,phase,r.subject_id]);return true;
      }
      await db.query("UPDATE shared_bot_lookup_rotations SET phase='complete',cursor_subject='' WHERE application_id=$1 AND channel=$2 AND bot_id=$3",a);return false;
    });},
    async finish(c){return tx(c,async(db,a,m)=>{
      if(m.state!=='running'||m.phase!=='complete'||m.moved!==m.total||await count(db,c,a)!==Number(m.total))throw new Error('Bot rotation incomplete');
      await db.query("UPDATE shared_bot_lookup_rotations SET state='done' WHERE application_id=$1 AND channel=$2 AND bot_id=$3",a);return {...view(m),state:'done'};
    });}
  };
}
