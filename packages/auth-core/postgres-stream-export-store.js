const id=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[^\x21-\x7e]/.test(v);
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const index=v=>Number.isInteger(v)&&v>=0&&v<256;
const size=v=>Number.isInteger(v)&&v>=1&&v<=1048576;
const args=c=>{if(!c||!id(c.applicationId)||!id(c.subjectId)||!hex(c.archiveId))throw new TypeError('Invalid stream scope');return [c.applicationId,c.subjectId,c.archiveId];};
const live="e.expires_at>floor(extract(epoch from clock_timestamp()))::bigint";
export function createPostgresStreamExportStore(pool){
  if(typeof pool?.connect!=='function'||typeof pool?.query!=='function')throw new TypeError('Expected PostgreSQL pool');
  async function tx(c,fn){
    const a=args(c),db=await pool.connect();try{
      await db.query('BEGIN');
      const account=(await db.query('SELECT status FROM shared_auth_accounts WHERE application_id=$1 AND subject_id=$2 FOR UPDATE',a.slice(0,2))).rows[0];
      if(account?.status!=='active')throw new Error('Stream export account unavailable');
      const r=await fn(db,a);await db.query('COMMIT');return r;
    }catch(e){try{await db.query('ROLLBACK');}catch{}throw e;}finally{db.release();}
  }
  async function building(db,a){
    const row=(await db.query("SELECT e.chunk_count,e.size_bytes,e.expires_at FROM shared_stream_exports e WHERE e.application_id=$1 AND e.subject_id=$2 AND e.archive_id=$3 AND e.state='building' AND "+live+" FOR UPDATE",a)).rows[0];
    if(!row)throw new Error('Stream export unavailable');return row;
  }
  return {
    async begin(c){
      if(!Number.isInteger(c.ttlSeconds)||c.ttlSeconds<60||c.ttlSeconds>86400)throw new TypeError('Invalid stream TTL');
      return tx(c,async(db,a)=>{
        const count=Number((await db.query('SELECT count(*) AS n FROM shared_stream_exports WHERE application_id=$1 AND subject_id=$2',a.slice(0,2))).rows[0].n);
        if(count>=2)throw new Error('Stream export quota exceeded');
        const now=Number((await db.query('SELECT floor(extract(epoch from clock_timestamp()))::bigint AS n')).rows[0].n);
        await db.query('INSERT INTO shared_stream_exports(application_id,subject_id,archive_id,created_at,expires_at) VALUES($1,$2,$3,$4,$5)',[...a,now,now+c.ttlSeconds]);return true;
      });
    },
    async append(c){
      if(!index(c.index)||!size(c.sizeBytes)||!c.envelope)throw new TypeError('Invalid stream chunk');
      return tx(c,async(db,a)=>{
        const r=await building(db,a);
        if(r.chunk_count!==c.index||r.size_bytes!==c.index*1048576)throw new Error('Invalid stream chunk sequence');
        await db.query('INSERT INTO shared_stream_export_chunks(application_id,archive_id,chunk_index,size_bytes,envelope) VALUES($1,$2,$3,$4,$5)',[a[0],a[2],c.index,c.sizeBytes,c.envelope]);
        await db.query('UPDATE shared_stream_exports SET chunk_count=chunk_count+1,size_bytes=size_bytes+$4 WHERE application_id=$1 AND subject_id=$2 AND archive_id=$3',[...a,c.sizeBytes]);return true;
      });
    },
    async finish(c){
      if(!Number.isInteger(c.chunkCount)||c.chunkCount<1||c.chunkCount>256||!Number.isInteger(c.sizeBytes)||c.sizeBytes<1024||c.sizeBytes>268435456||Math.ceil(c.sizeBytes/1048576)!==c.chunkCount||!c.seal)throw new TypeError('Invalid stream completion');
      return tx(c,async(db,a)=>{
        const r=await building(db,a);
        if(r.chunk_count!==c.chunkCount||r.size_bytes!==c.sizeBytes)throw new Error('Invalid stream completion');
        await db.query("UPDATE shared_stream_exports SET state='ready',seal=$4 WHERE application_id=$1 AND subject_id=$2 AND archive_id=$3",[...a,c.seal]);
        return {archiveId:c.archiveId,chunkCount:c.chunkCount,sizeBytes:c.sizeBytes,expiresAt:Number(r.expires_at)};
      });
    },
    async read(c){
      const a=args(c);const r=(await pool.query("SELECT e.seal,e.chunk_count,e.size_bytes,e.expires_at FROM shared_stream_exports e JOIN shared_auth_accounts a USING(application_id,subject_id) WHERE e.application_id=$1 AND e.subject_id=$2 AND e.archive_id=$3 AND a.status='active' AND e.state='ready' AND "+live,a)).rows[0];
      return r?{seal:r.seal,chunkCount:r.chunk_count,sizeBytes:r.size_bytes,expiresAt:Number(r.expires_at)}:null;
    },
    async readChunk(c){
      const a=args(c);if(!index(c.index))throw new TypeError('Invalid stream chunk index');
      const r=(await pool.query("SELECT ch.envelope,ch.size_bytes FROM shared_stream_export_chunks ch JOIN shared_stream_exports e USING(application_id,archive_id) JOIN shared_auth_accounts a ON a.application_id=e.application_id AND a.subject_id=e.subject_id WHERE e.application_id=$1 AND e.subject_id=$2 AND e.archive_id=$3 AND ch.chunk_index=$4 AND a.status='active' AND e.state='ready' AND "+live,[...a,c.index])).rows[0];
      return r?{envelope:r.envelope,sizeBytes:r.size_bytes}:null;
    },
    async prune(c){
      if(!id(c?.applicationId)||!Number.isInteger(c.limit)||c.limit<1||c.limit>10)throw new TypeError('Invalid stream prune scope');
      return (await pool.query("WITH doomed AS (SELECT archive_id FROM shared_stream_exports WHERE application_id=$1 AND expires_at<=floor(extract(epoch from clock_timestamp()))::bigint ORDER BY expires_at,archive_id LIMIT $2 FOR UPDATE SKIP LOCKED) DELETE FROM shared_stream_exports e USING doomed d WHERE e.application_id=$1 AND e.archive_id=d.archive_id",[c.applicationId,c.limit])).rowCount;
    },
    async listMediaPage(c){
      if(!id(c?.applicationId)||!id(c.subjectId)||typeof c.after!=='string'||(c.after!==''&&!/^[a-f0-9-]{36}$/.test(c.after)))throw new TypeError('Invalid media page scope');
      return (await pool.query("SELECT object_id,mime_type,size_bytes FROM shared_media_objects WHERE application_id=$1 AND owner_id=$2 AND status='active' AND object_id>$3 ORDER BY object_id LIMIT 50",[c.applicationId,c.subjectId,c.after])).rows.map(r=>({objectId:r.object_id,mimeType:r.mime_type,sizeBytes:Number(r.size_bytes)}));
    }
  };
}
