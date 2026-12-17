const id=(v,max=256)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
function args(c){if(!c||!id(c.applicationId)||!id(c.sourceKeyId,128)||!id(c.targetKeyId,128)||c.sourceKeyId===c.targetKeyId)throw new TypeError('Invalid media rotation scope');return [c.applicationId,c.sourceKeyId,c.targetKeyId];}
export function createPostgresMediaRotationStore(pool){
  if(typeof pool?.connect!=='function'||typeof pool?.query!=='function')throw new TypeError('Expected PostgreSQL pool');
  async function tx(fn){const db=await pool.connect();try{await db.query('BEGIN');const r=await fn(db);await db.query('COMMIT');return r;}catch(e){try{await db.query('ROLLBACK');}catch{}throw e;}finally{db.release();}}
  return {
    async countRemaining(c){const a=args(c),n=Number((await pool.query('SELECT count(*) AS n FROM shared_media_objects WHERE application_id=$1 AND (key_id=$2 OR rotation_target_key_id=$2)',a.slice(0,2))).rows[0].n);if(!Number.isSafeInteger(n)||n<0)throw new Error('Invalid rotation count');return n;},
    async rotateOne(c,replace){
      const a=args(c);if(typeof replace!=='function')throw new TypeError('Invalid media rotation callback');
      // Commit the recovery marker before touching the filesystem.
      const objectId=await tx(async db=>{
        const row=(await db.query("SELECT object_id FROM shared_media_objects m WHERE application_id=$1 AND key_id=$2 AND status='active' AND (rotation_target_key_id IS NULL OR rotation_target_key_id=$3) AND NOT EXISTS (SELECT 1 FROM shared_media_holds h WHERE h.application_id=m.application_id AND h.object_id=m.object_id) ORDER BY object_id LIMIT 1 FOR UPDATE",a)).rows[0];
        if(!row)return null;
        await db.query('UPDATE shared_media_objects SET rotation_target_key_id=$3 WHERE application_id=$1 AND object_id=$2',[c.applicationId,row.object_id,c.targetKeyId]);return row.object_id;
      });
      if(!objectId)return false;
      return tx(async db=>{
        const loc=[c.applicationId,objectId];
        const row=(await db.query('SELECT owner_id,size_bytes,mime_type,key_id,status,rotation_target_key_id FROM shared_media_objects WHERE application_id=$1 AND object_id=$2 FOR UPDATE',loc)).rows[0];
        if(!row||row.status!=='active'||row.key_id!==c.sourceKeyId||row.rotation_target_key_id!==c.targetKeyId)return false;
        if((await db.query('SELECT 1 FROM shared_media_holds WHERE application_id=$1 AND object_id=$2 LIMIT 1',loc)).rowCount)return false;
        await replace({objectId,ownerId:row.owner_id,sizeBytes:Number(row.size_bytes),mimeType:row.mime_type});
        const r=await db.query('UPDATE shared_media_objects SET key_id=$3,rotation_target_key_id=NULL WHERE application_id=$1 AND object_id=$2',[...loc,c.targetKeyId]);
        if(r.rowCount!==1)throw new Error('Media rotation metadata write failed');return true;
      });
    }
  };
}
