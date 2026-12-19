const validId=v=>typeof v==='string'&&/^[\x21-\x7e]{1,256}$/.test(v);
const positive=v=>Number.isSafeInteger(v)&&v>0;
export function createPostgresMediaQuotaStore(pool){
 if(!pool||typeof pool.connect!=='function')throw new TypeError('Expected PostgreSQL pool');
 async function locked(r,fn){
  if(!validId(r.applicationId)||!validId(r.ownerId))throw new TypeError('Invalid quota scope');
  const scope=[r.applicationId,r.ownerId],db=await pool.connect();let discard=false;
  try{
   await db.query('BEGIN');
   await db.query('INSERT INTO shared_media_quota_scopes(application_id,owner_id) VALUES($1,$2) ON CONFLICT DO NOTHING',scope);
   await db.query('SELECT owner_id FROM shared_media_quota_scopes WHERE application_id=$1 AND owner_id=$2 FOR UPDATE',scope);
   const result=await fn(db,scope);await db.query('COMMIT');return result;
  }catch(e){try{await db.query('ROLLBACK');}catch{discard=true;}throw e;}finally{db.release(discard);}
 }
 async function usage(db,scope){
  const {rows:[r]}=await db.query('SELECT count(*) AS objects,coalesce(sum(size_bytes),0) AS bytes FROM shared_media_quota_entries WHERE application_id=$1 AND owner_id=$2',scope);
  const objects=Number(r.objects),bytes=Number(r.bytes);
  if(!Number.isSafeInteger(objects)||objects<0||!Number.isSafeInteger(bytes)||bytes<0)throw new Error('Invalid quota totals');
  return {objects,bytes};
 }
 return Object.freeze({
  async reserve(r){
   if(!validId(r.objectId)||!positive(r.estimatedBytes)||!positive(r.maxObjects)||!positive(r.maxBytes))throw new TypeError('Invalid quota reservation');
   return locked(r,async(db,s)=>{
    const u=await usage(db,s);
    if(u.objects>=r.maxObjects||r.estimatedBytes>r.maxBytes-u.bytes)return false;
    return (await db.query("INSERT INTO shared_media_quota_entries(application_id,owner_id,object_id,size_bytes,state) VALUES($1,$2,$3,$4,'reserved') ON CONFLICT DO NOTHING",[...s,r.objectId,r.estimatedBytes])).rowCount===1;
   });
  },
  async commit(r){
   if(!validId(r.objectId)||!positive(r.actualBytes)||!positive(r.maxBytes))throw new TypeError('Invalid quota commit');
   return locked(r,async(db,s)=>{
    const args=[...s,r.objectId],{rows:[old]}=await db.query('SELECT size_bytes,state FROM shared_media_quota_entries WHERE application_id=$1 AND owner_id=$2 AND object_id=$3',args);
    if(!old)return false;
    if(old.state==='committed')return Number(old.size_bytes)===r.actualBytes;
    const u=await usage(db,s);
    if(r.actualBytes>r.maxBytes-u.bytes+Number(old.size_bytes))return false;
    return (await db.query("UPDATE shared_media_quota_entries SET size_bytes=$4,state='committed' WHERE application_id=$1 AND owner_id=$2 AND object_id=$3",[...args,r.actualBytes])).rowCount===1;
   });
  },
  async release(r){
   if(!validId(r.objectId))throw new TypeError('Invalid quota object');
   return locked(r,async(db,s)=>{await db.query('DELETE FROM shared_media_quota_entries WHERE application_id=$1 AND owner_id=$2 AND object_id=$3',[...s,r.objectId]);return true;});
  },
  async findEntry({applicationId,ownerId,objectId}={}){
   if(!validId(applicationId)||!validId(ownerId)||!validId(objectId))throw new TypeError('Invalid quota lookup');
   const {rows}=await pool.query('SELECT object_id,size_bytes,state FROM shared_media_quota_entries WHERE application_id=$1 AND owner_id=$2 AND object_id=$3',[applicationId,ownerId,objectId]);
   if(!rows.length)return null;
   const row=rows[0],sizeBytes=Number(row.size_bytes);
   if(row.object_id!==objectId||!positive(sizeBytes)||!['reserved','committed'].includes(row.state))throw new Error('Invalid quota lookup row');
   return {objectId,sizeBytes,state:row.state};
  },
  async listEntries({applicationId,ownerId,afterObjectId=null,limit=50}={}){
   if(!validId(applicationId)||!validId(ownerId)||(afterObjectId!==null&&!validId(afterObjectId))||!Number.isInteger(limit)||limit<1||limit>200)throw new TypeError('Invalid quota inventory page');
   const {rows}=await pool.query('SELECT object_id,size_bytes,state FROM shared_media_quota_entries WHERE application_id=$1 AND owner_id=$2 AND ($3::varchar IS NULL OR object_id>$3) ORDER BY object_id LIMIT $4',[applicationId,ownerId,afterObjectId,limit+1]);
   const page=rows.slice(0,limit),entries=page.map(row=>{
    const sizeBytes=Number(row.size_bytes);
    if(!validId(row.object_id)||!positive(sizeBytes)||!['reserved','committed'].includes(row.state))throw new Error('Invalid quota inventory row');
    return {objectId:row.object_id,sizeBytes,state:row.state};
   });
   return {entries,done:rows.length<=limit,nextAfter:rows.length>limit?page.at(-1).object_id:null};
  },
  async usage(r){return locked(r,usage);}
 });
}
