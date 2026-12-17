const id=(v,max=256)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
const fields={queue:['shared_notification_jobs','payload_envelope'],telegram_bindings:['shared_telegram_bindings','chat_envelope'],telegram_attempts:['shared_telegram_attempts','chat_envelope'],max_bindings:['shared_max_bindings','user_envelope'],max_attempts:['shared_max_attempts','user_envelope']};
function scope(c){
  if(!c||!id(c.applicationId)||!id(c.sourceKeyId,128)||!id(c.targetKeyId,128)||c.sourceKeyId===c.targetKeyId||!Object.hasOwn(fields,c.kind)||(c.kind==='queue'?c.botId!=null:typeof c.botId!=='string'||!/^[1-9][0-9]{0,15}$/.test(c.botId)))throw new TypeError('Invalid rotation scope');
  const [table,column]=fields[c.kind],queue=c.kind==='queue';
  return {table,column,queue,filter:`application_id=$1 AND ${column}->>'keyId'=$2${queue?'':' AND bot_id=$3'}`,args:queue?[c.applicationId,c.sourceKeyId]:[c.applicationId,c.sourceKeyId,c.botId]};
}
export function createPostgresNotificationRotationStore(pool){
  if(typeof pool?.connect!=='function'||typeof pool?.query!=='function')throw new TypeError('Expected PostgreSQL pool');
  return {
    async countRemaining(c){
      const {table,filter,args}=scope(c);
      const n=Number((await pool.query(`SELECT count(*) AS n FROM ${table} WHERE ${filter}`,args)).rows[0].n);
      if(!Number.isSafeInteger(n)||n<0)throw new Error('Invalid rotation count');return n;
    },
    async rotateOne(c,transform){
      const {table,column,queue,filter,args}=scope(c);if(typeof transform!=='function')throw new TypeError('Invalid rotation transform');
      const db=await pool.connect();try{
        await db.query('BEGIN');
        const row=(await db.query(`SELECT ${queue?'job_id AS record_id':'subject_id,bot_id,attempt_id AS record_id'},${column} AS envelope FROM ${table} WHERE ${filter}${queue?" AND status<>'processing'":''} ORDER BY ${queue?'job_id':'subject_id'} LIMIT 1 FOR UPDATE`,args)).rows[0];
        if(!row){await db.query('COMMIT');return false;}
        const envelope=transform({recordId:row.record_id,subjectId:row.subject_id,botId:row.bot_id,envelope:row.envelope});
        if(!envelope||envelope.keyId!==c.targetKeyId)throw new Error('Invalid rotation target');
        const r=await db.query(`UPDATE ${table} SET ${column}=$2 WHERE application_id=$1 AND ${queue?'job_id=$3': 'bot_id=$3 AND subject_id=$4 AND attempt_id=$5'}`,queue?[c.applicationId,envelope,row.record_id]:[c.applicationId,envelope,row.bot_id,row.subject_id,row.record_id]);
        if(r.rowCount!==1)throw new Error('Rotation write failed');
        await db.query('COMMIT');return true;
      }catch(e){try{await db.query('ROLLBACK');}catch{}throw e;}finally{db.release();}
    }
  };
}
