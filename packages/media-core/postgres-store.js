const FORMATS=new Set(['image/jpeg','image/png','image/webp']);
const validId=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[\x00-\x20\x7f]/.test(v);
const validObjectId=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v);
const validKeyId=v=>validId(v)&&v.length<=128;
function safeInteger(value){
  const n=typeof value==='number'?value:Number(value);
  if(!Number.isSafeInteger(n)||n<0)throw new TypeError('Invalid PostgreSQL media metadata integer');
  return n;
}
function validateMetadata(m){
  if(!m||typeof m!=='object'||Array.isArray(m)||!validId(m.applicationId)||!validObjectId(m.objectId)||
    !validId(m.ownerId)||!FORMATS.has(m.mimeType)||!Number.isSafeInteger(m.sizeBytes)||m.sizeBytes<1||m.sizeBytes>10*1024*1024||
    !Number.isSafeInteger(m.width)||m.width<1||m.width>20000||!Number.isSafeInteger(m.height)||m.height<1||m.height>20000||
    m.width*m.height>100000000||!validKeyId(m.keyId)||!Number.isSafeInteger(m.createdAt)||m.createdAt<0||m.status!=='active')
    throw new TypeError('Invalid media metadata');
}
function mapRow(row){
  const value={applicationId:row.application_id,objectId:row.object_id,ownerId:row.owner_id,mimeType:row.mime_type,
    sizeBytes:safeInteger(row.size_bytes),width:safeInteger(row.width),height:safeInteger(row.height),keyId:row.key_id,
    createdAt:safeInteger(row.created_at),status:row.status};
  if(!validId(value.applicationId)||!validObjectId(value.objectId)||!validId(value.ownerId)||!FORMATS.has(value.mimeType)||
    value.sizeBytes<1||value.sizeBytes>10*1024*1024||value.width<1||value.width>20000||value.height<1||value.height>20000||
    value.width*value.height>100000000||!validKeyId(value.keyId)||!['active','deleting'].includes(value.status))
    throw new Error('Persisted media metadata is invalid');
  if(row.rotation_target_key_id!=null){if(!validKeyId(row.rotation_target_key_id)||row.rotation_target_key_id===value.keyId)throw new Error('Invalid media rotation target');value.rotationTargetKeyId=row.rotation_target_key_id;}
  return value;
}
export function createPostgresMediaMetadataStore(pool){
  if(!pool||typeof pool.connect!=='function'||typeof pool.query!=='function')throw new TypeError('Expected PostgreSQL Pool');
  async function transaction(fn){
    const db=await pool.connect();
    try{await db.query('BEGIN');const value=await fn(db);await db.query('COMMIT');return value;}
    catch(error){try{await db.query('ROLLBACK');}catch{}throw error;}
    finally{db.release();}
  }
  function ids(applicationId,objectId){
    if(!validId(applicationId)||!validObjectId(objectId))throw new TypeError('Invalid media object identifier');
  }
  return Object.freeze({
    async insert(metadata){
      validateMetadata(metadata);
      try{
        const r=await pool.query(
          'INSERT INTO shared_media_objects(application_id,object_id,owner_id,mime_type,size_bytes,width,height,key_id,created_at,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING object_id',
          [metadata.applicationId,metadata.objectId,metadata.ownerId,metadata.mimeType,metadata.sizeBytes,metadata.width,metadata.height,metadata.keyId,metadata.createdAt,'active']);
        return r.rowCount===1;
      }catch(error){if(error?.code==='23505')return false;throw error;}
    },
    async listOwnerIdsPage({applicationId,ownerId,after=null,limit}={}){
      if(!validId(applicationId)||!validId(ownerId)||(after!==null&&!validObjectId(after))||!Number.isInteger(limit)||limit<1||limit>201)throw new TypeError('Invalid owner inventory page');
      const r=await pool.query('SELECT object_id FROM shared_media_objects WHERE application_id=$1 AND owner_id=$2 AND ($3::varchar IS NULL OR object_id>$3) ORDER BY object_id LIMIT $4',[applicationId,ownerId,after,limit]);
      return r.rows.map(row=>row.object_id);
    },
    async listIdsPage({applicationId,after=null,limit}={}){
      if(!validId(applicationId)||(after!==null&&!validObjectId(after))||!Number.isInteger(limit)||limit<1||limit>201)throw new TypeError('Invalid media inventory page');
      const r=await pool.query('SELECT object_id FROM shared_media_objects WHERE application_id=$1 AND ($2::varchar IS NULL OR object_id>$2) ORDER BY object_id LIMIT $3',[applicationId,after,limit]);
      return r.rows.map(row=>row.object_id);
    },
    async listIds({applicationId,limit}={}){
      if(!validId(applicationId)||!Number.isInteger(limit)||limit<1||limit>2001)throw new TypeError('Invalid media inventory scope');
      const r=await pool.query('SELECT object_id FROM shared_media_objects WHERE application_id=$1 ORDER BY object_id LIMIT $2',[applicationId,limit]);
      return r.rows.map(row=>row.object_id);
    },
    async find(applicationId,objectId){
      ids(applicationId,objectId);
      const r=await pool.query(
        'SELECT application_id,object_id,owner_id,mime_type,size_bytes,width,height,key_id,created_at,status,rotation_target_key_id FROM shared_media_objects WHERE application_id=$1 AND object_id=$2',
        [applicationId,objectId]);
      return r.rows[0]?mapRow(r.rows[0]):null;
    },
    async markDeleting({applicationId,objectId,ownerId}={}){
      ids(applicationId,objectId);
      if(!validId(ownerId))throw new TypeError('Invalid media owner ID');
      return transaction(async db=>{
        const r=await db.query('SELECT owner_id,status FROM shared_media_objects WHERE application_id=$1 AND object_id=$2 FOR UPDATE',
          [applicationId,objectId]);
        const row=r.rows[0];
        if(!row||row.owner_id!==ownerId||!['active','deleting'].includes(row.status))return false;
        if((await db.query('SELECT 1 FROM shared_media_holds WHERE application_id=$1 AND object_id=$2 LIMIT 1',[applicationId,objectId])).rowCount)return false;
        if(row.status==='active')await db.query("UPDATE shared_media_objects SET status='deleting' WHERE application_id=$1 AND object_id=$2 AND owner_id=$3",
          [applicationId,objectId,ownerId]);
        return true;
      });
    },
    async delete({applicationId,objectId,ownerId}={}){
      ids(applicationId,objectId);
      if(!validId(ownerId))throw new TypeError('Invalid media owner ID');
      const r=await pool.query("DELETE FROM shared_media_objects WHERE application_id=$1 AND object_id=$2 AND owner_id=$3 AND status='deleting' RETURNING object_id",
        [applicationId,objectId,ownerId]);
      return r.rowCount===1;
    }
  });
}
