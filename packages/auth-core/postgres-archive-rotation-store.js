const id=(v,max=256)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
function scope(c){
  if(!c||!id(c.applicationId)||!id(c.sourceKeyId,128)||!id(c.targetKeyId,128)||c.sourceKeyId===c.targetKeyId)throw new TypeError('Invalid archive rotation scope');
  if(c.kind==='archives')return ['shared_export_archives','envelope',false];
  if(c.kind==='stream_seals')return ['shared_stream_exports','seal',false];
  if(c.kind==='stream_chunks')return ['shared_stream_export_chunks','envelope',true];
  throw new TypeError('Invalid archive rotation kind');
}
export function createPostgresArchiveRotationStore(pool){
  if(typeof pool?.connect!=='function'||typeof pool?.query!=='function')throw new TypeError('Expected PostgreSQL pool');
  return {
    async countRemaining(c){
      const [table,column]=scope(c);
      const n=Number((await pool.query(`SELECT count(*) AS n FROM ${table} WHERE application_id=$1 AND ${column}->>'keyId'=$2`,[c.applicationId,c.sourceKeyId])).rows[0].n);
      if(!Number.isSafeInteger(n)||n<0)throw new Error('Invalid rotation count');return n;
    },
    async rotateOne(c,transform){
      const [table,column,chunk]=scope(c);if(typeof transform!=='function')throw new TypeError('Invalid archive rotation transform');
      const db=await pool.connect();try{
        await db.query('BEGIN');
        const select=chunk?`SELECT p.subject_id,r.archive_id,r.chunk_index,r.envelope FROM ${table} r JOIN shared_stream_exports p USING(application_id,archive_id) WHERE r.application_id=$1 AND r.envelope->>'keyId'=$2 ORDER BY r.archive_id,r.chunk_index LIMIT 1 FOR UPDATE OF r`:`SELECT subject_id,archive_id,${column} AS envelope FROM ${table} WHERE application_id=$1 AND ${column}->>'keyId'=$2 ORDER BY archive_id LIMIT 1 FOR UPDATE`;
        const row=(await db.query(select,[c.applicationId,c.sourceKeyId])).rows[0];
        if(!row){await db.query('COMMIT');return false;}
        const envelope=transform({subjectId:row.subject_id,archiveId:row.archive_id,index:row.chunk_index,envelope:row.envelope});
        if(!envelope||envelope.keyId!==c.targetKeyId)throw new Error('Invalid rotation target');
        const args=[c.applicationId,row.archive_id,envelope];if(chunk)args.push(row.chunk_index);
        const r=await db.query(`UPDATE ${table} SET ${column}=$3 WHERE application_id=$1 AND archive_id=$2${chunk?' AND chunk_index=$4':''}`,args);
        if(r.rowCount!==1)throw new Error('Archive rotation write failed');
        await db.query('COMMIT');return true;
      }catch(e){try{await db.query('ROLLBACK');}catch{}throw e;}finally{db.release();}
    }
  };
}
