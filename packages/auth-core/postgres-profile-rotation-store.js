const id=(v,max=256)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
function scope(c){
  if(!c||!id(c.applicationId)||!id(c.sourceKeyId,128)||!id(c.targetKeyId,128)||c.sourceKeyId===c.targetKeyId)throw new TypeError('Invalid rotation scope');
  if(c.kind==='profiles')return {table:'shared_auth_profiles',column:'profile_envelope',pk:'subject_id',object:"'profile' AS object_id"};
  if(c.kind==='contacts')return {table:'shared_auth_contacts',column:'contact_envelope',pk:'contact_id',object:'contact_id AS object_id'};
  throw new TypeError('Invalid rotation kind');
}
export function createPostgresProfileRotationStore(pool){
  if(typeof pool?.connect!=='function'||typeof pool?.query!=='function')throw new TypeError('Expected PostgreSQL pool');
  return {
    async countRemaining(c){
      const {table,column}=scope(c);
      const n=Number((await pool.query(`SELECT count(*) AS n FROM ${table} WHERE application_id=$1 AND ${column}->>'keyId'=$2`,[c.applicationId,c.sourceKeyId])).rows[0].n);
      if(!Number.isSafeInteger(n)||n<0)throw new Error('Invalid rotation count');return n;
    },
    async rotateOne(c,transform){
      const {table,column,pk,object}=scope(c);if(typeof transform!=='function')throw new TypeError('Invalid rotation transform');
      const db=await pool.connect();try{
        await db.query('BEGIN');
        const row=(await db.query(`SELECT subject_id,${pk} AS row_id,${object},${column} AS envelope FROM ${table} WHERE application_id=$1 AND ${column}->>'keyId'=$2 ORDER BY ${pk} LIMIT 1 FOR UPDATE`,[c.applicationId,c.sourceKeyId])).rows[0];
        if(!row){await db.query('COMMIT');return false;}
        const envelope=transform({subjectId:row.subject_id,objectId:row.object_id,envelope:row.envelope});
        if(!envelope||envelope.keyId!==c.targetKeyId)throw new Error('Invalid rotation target');
        const r=await db.query(`UPDATE ${table} SET ${column}=$3 WHERE application_id=$1 AND ${pk}=$2`,[c.applicationId,row.row_id,envelope]);
        if(r.rowCount!==1)throw new Error('Rotation write failed');
        await db.query('COMMIT');return true;
      }catch(e){try{await db.query('ROLLBACK');}catch{}throw e;}finally{db.release();}
    }
  };
}
