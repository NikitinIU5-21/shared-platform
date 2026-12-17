const id=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[^\x21-\x7e]/.test(v);
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function scope(c,archive=true){if(!c||!id(c.applicationId)||!id(c.subjectId)||(archive&&!hex(c.archiveId)))throw new TypeError('Invalid archive scope');return [c.applicationId,c.subjectId];}
export function createPostgresExportStore(pool){
  if(typeof pool?.connect!=='function'||typeof pool?.query!=='function')throw new TypeError('Expected PostgreSQL pool');
  return {
    async create(c){
      const a=scope(c);if(!Number.isInteger(c.sizeBytes)||c.sizeBytes<1024||c.sizeBytes>8388608||!Number.isInteger(c.ttlSeconds)||c.ttlSeconds<60||c.ttlSeconds>86400||!c.envelope)throw new TypeError('Invalid archive record');
      const db=await pool.connect();try{
        await db.query('BEGIN');
        const account=(await db.query('SELECT status FROM shared_auth_accounts WHERE application_id=$1 AND subject_id=$2 FOR UPDATE',a)).rows[0];
        if(account?.status!=='active')throw new Error('Archive account unavailable');
        const count=Number((await db.query('SELECT count(*) AS n FROM shared_export_archives WHERE application_id=$1 AND subject_id=$2',a)).rows[0].n);
        if(count>=5)throw new Error('Archive quota exceeded');
        const now=Number((await db.query('SELECT floor(extract(epoch from clock_timestamp()))::bigint AS n')).rows[0].n),expiresAt=now+c.ttlSeconds;
        await db.query('INSERT INTO shared_export_archives(application_id,subject_id,archive_id,envelope,size_bytes,created_at,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7)',[...a,c.archiveId,c.envelope,c.sizeBytes,now,expiresAt]);
        await db.query('COMMIT');return {archiveId:c.archiveId,sizeBytes:c.sizeBytes,expiresAt};
      }catch(e){try{await db.query('ROLLBACK');}catch{}throw e;}finally{db.release();}
    },
    async read(c){
      const a=scope(c);const row=(await pool.query("SELECT e.envelope,e.size_bytes,e.expires_at FROM shared_export_archives e JOIN shared_auth_accounts a USING(application_id,subject_id) WHERE e.application_id=$1 AND e.subject_id=$2 AND e.archive_id=$3 AND a.status='active' AND e.expires_at>floor(extract(epoch from clock_timestamp()))::bigint",[...a,c.archiveId])).rows[0];
      return row?{envelope:row.envelope,sizeBytes:Number(row.size_bytes),expiresAt:Number(row.expires_at)}:null;
    },
    async prune(c){
      if(!id(c?.applicationId)||!Number.isInteger(c.limit)||c.limit<1||c.limit>1000)throw new TypeError('Invalid archive cleanup scope');
      return (await pool.query("WITH doomed AS (SELECT archive_id FROM shared_export_archives WHERE application_id=$1 AND expires_at<=floor(extract(epoch from clock_timestamp()))::bigint ORDER BY expires_at,archive_id LIMIT $2 FOR UPDATE SKIP LOCKED) DELETE FROM shared_export_archives e USING doomed d WHERE e.application_id=$1 AND e.archive_id=d.archive_id",[c.applicationId,c.limit])).rowCount;
    },
    async listOwnedMedia(c){
      const a=scope(c,false);if(!Number.isInteger(c.limit)||c.limit<1||c.limit>101)throw new TypeError('Invalid media export limit');
      return (await pool.query("SELECT object_id,mime_type,size_bytes FROM shared_media_objects WHERE application_id=$1 AND owner_id=$2 AND status='active' ORDER BY object_id LIMIT $3",[...a,c.limit])).rows.map(r=>({objectId:r.object_id,mimeType:r.mime_type,sizeBytes:Number(r.size_bytes)}));
    }
  };
}
