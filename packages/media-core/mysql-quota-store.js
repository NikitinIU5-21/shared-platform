const validId=v=>typeof v==='string'&&/^[\x21-\x7e]{1,256}$/.test(v);
const positive=v=>Number.isSafeInteger(v)&&v>0;
const safe=v=>{const n=Number(v);if(!Number.isSafeInteger(n)||n<0)throw new Error('Invalid quota totals');return n;};
export function createMysqlMediaQuotaStore(pool){
 if(!pool||typeof pool.getConnection!=='function')throw new TypeError('Expected MySQL promise pool');
 async function locked(r,fn){
  if(!validId(r.applicationId)||!validId(r.ownerId))throw new TypeError('Invalid quota scope');
  const db=await pool.getConnection();let begun=false;
  try{
   await db.beginTransaction();begun=true;
   await db.execute('INSERT INTO shared_media_quota_scopes(application_id,owner_id) VALUES(?,?) ON DUPLICATE KEY UPDATE owner_id=VALUES(owner_id)',[r.applicationId,r.ownerId]);
   const [scope]=await db.execute('SELECT owner_id FROM shared_media_quota_scopes WHERE application_id=? AND owner_id=? FOR UPDATE',[r.applicationId,r.ownerId]);
   if(scope.length!==1)throw new Error('Quota scope lock unavailable');
   const result=await fn(db,[r.applicationId,r.ownerId]);
   await db.commit();begun=false;return result;
  }catch(e){if(begun)try{await db.rollback();}catch{}throw e;}finally{db.release();}
 }
 async function usage(db,s){
  const [rows]=await db.execute('SELECT COUNT(*) AS objects,COALESCE(SUM(size_bytes),0) AS bytes FROM shared_media_quota_entries WHERE application_id=? AND owner_id=?',s);
  return {objects:safe(rows[0].objects),bytes:safe(rows[0].bytes)};
 }
 return Object.freeze({
  async reserve(r){
   if(!validId(r.objectId)||!positive(r.estimatedBytes)||!positive(r.maxObjects)||!positive(r.maxBytes))throw new TypeError('Invalid quota reservation');
   return locked(r,async(db,s)=>{
    const u=await usage(db,s);if(u.objects>=r.maxObjects||r.estimatedBytes>r.maxBytes-u.bytes)return false;
    const [result]=await db.execute("INSERT INTO shared_media_quota_entries(application_id,owner_id,object_id,size_bytes,state) VALUES(?,?,?,?,'reserved') ON DUPLICATE KEY UPDATE object_id=object_id",[...s,r.objectId,r.estimatedBytes]);
    return result.affectedRows===1;
   });
  },
  async commit(r){
   if(!validId(r.objectId)||!positive(r.actualBytes)||!positive(r.maxBytes))throw new TypeError('Invalid quota commit');
   return locked(r,async(db,s)=>{
    const [rows]=await db.execute('SELECT size_bytes,state FROM shared_media_quota_entries WHERE application_id=? AND owner_id=? AND object_id=?',[...s,r.objectId]);
    if(!rows.length)return false;
    const old=safe(rows[0].size_bytes);
    if(rows[0].state==='committed')return old===r.actualBytes;
    const u=await usage(db,s);if(r.actualBytes>r.maxBytes-u.bytes+old)return false;
    const [result]=await db.execute("UPDATE shared_media_quota_entries SET size_bytes=?,state='committed' WHERE application_id=? AND owner_id=? AND object_id=? AND state='reserved'",[r.actualBytes,...s,r.objectId]);
    return result.affectedRows===1;
   });
  },
  async release(r){
   if(!validId(r.objectId))throw new TypeError('Invalid quota object');
   return locked(r,async(db,s)=>{await db.execute('DELETE FROM shared_media_quota_entries WHERE application_id=? AND owner_id=? AND object_id=?',[...s,r.objectId]);return true;});
  },
  async findEntry({applicationId,ownerId,objectId}={}){
   if(!validId(applicationId)||!validId(ownerId)||!validId(objectId))throw new TypeError('Invalid quota lookup');
   const [rows]=await pool.execute('SELECT object_id,size_bytes,state FROM shared_media_quota_entries WHERE application_id=? AND owner_id=? AND object_id=?',[applicationId,ownerId,objectId]);
   if(!rows.length)return null;
   const row=rows[0],sizeBytes=Number(row.size_bytes);
   if(row.object_id!==objectId||!positive(sizeBytes)||!['reserved','committed'].includes(row.state))throw new Error('Invalid quota lookup row');
   return {objectId,sizeBytes,state:row.state};
  },
  async listEntries({applicationId,ownerId,afterObjectId=null,limit=50}={}){
   if(!validId(applicationId)||!validId(ownerId)||(afterObjectId!==null&&!validId(afterObjectId))||!Number.isInteger(limit)||limit<1||limit>200)throw new TypeError('Invalid quota inventory page');
   let sql='SELECT object_id,size_bytes,state FROM shared_media_quota_entries WHERE application_id=? AND owner_id=?',args=[applicationId,ownerId];
   if(afterObjectId!==null){sql+=' AND object_id>?';args.push(afterObjectId);}
   sql+=' ORDER BY object_id LIMIT '+String(limit+1);
   const [rows]=await pool.execute(sql,args);
   const page=rows.slice(0,limit),entries=page.map(row=>{
    const sizeBytes=safe(row.size_bytes);
    if(!validId(row.object_id)||!positive(sizeBytes)||!['reserved','committed'].includes(row.state))throw new Error('Invalid quota inventory row');
    return {objectId:row.object_id,sizeBytes,state:row.state};
   });
   return {entries,done:rows.length<=limit,nextAfter:rows.length>limit?page.at(-1).object_id:null};
  },
  async usage(r){return locked(r,usage);}
 });
}
