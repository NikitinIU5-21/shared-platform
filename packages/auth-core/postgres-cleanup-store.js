async function ownerGuard(db,c){
  const m=(await db.query('SELECT state,target_tag FROM shared_notification_owner_rotations WHERE application_id=$1 FOR SHARE',[c.applicationId])).rows[0];
  if(m&&(m.state!=='done'||m.target_tag!==c.ownerKeyTag))throw new Error('Notification owner migration blocked or key mismatch');
}
const id=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[^\x21-\x7e]/.test(v);
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const oid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
export function createPostgresAccountCleanupStore(pool){
  if(typeof pool?.connect!=='function')throw new TypeError('Expected PostgreSQL pool');
  async function tx(c,fn){
    if(!c||!id(c.applicationId)||!id(c.subjectId)||!hex(c.requestId)||!hex(c.ownerDigest))throw new TypeError('Invalid cleanup scope');
    const db=await pool.connect();try{
      await db.query('BEGIN');
      await ownerGuard(db,c);
      const a=[c.applicationId,c.subjectId];
      const account=(await db.query('SELECT status FROM shared_auth_accounts WHERE application_id=$1 AND subject_id=$2 FOR UPDATE',a)).rows[0];
      const req=(await db.query('SELECT request_id FROM shared_auth_deletion_requests WHERE application_id=$1 AND subject_id=$2',a)).rows[0];
      if(account?.status!=='disabled'||req?.request_id!==c.requestId)throw new Error('Stale account cleanup request');
      const result=await fn(db,a);await db.query('COMMIT');return result;
    }catch(e){try{await db.query('ROLLBACK');}catch{}throw e;}finally{db.release();}
  }
  function limit(c){if(!Number.isInteger(c.limit)||c.limit<1||c.limit>100)throw new TypeError('Invalid cleanup batch size');return c.limit;}
  return {
    async removeNotifications(c){
      const n=limit(c);
      return tx(c,async db=>{
        const a=[c.applicationId,c.ownerDigest];
        const removed=await db.query(`WITH doomed AS (
          SELECT job_id FROM shared_notification_jobs WHERE application_id=$1 AND owner_digest=$2 AND status IN ('queued','retry','sent','failed') AND NOT EXISTS (SELECT 1 FROM shared_notification_holds h WHERE h.application_id=shared_notification_jobs.application_id AND h.job_id=shared_notification_jobs.job_id)
          ORDER BY job_id LIMIT $3 FOR UPDATE SKIP LOCKED
        ) DELETE FROM shared_notification_jobs j USING doomed d WHERE j.application_id=$1 AND j.owner_digest=$2 AND j.job_id=d.job_id`,[...a,n]);
        await db.query('DELETE FROM shared_notification_preferences WHERE application_id=$1 AND owner_digest=$2',a);
        return removed.rowCount;
      });
    },
    async markMediaBatch(c){
      const n=limit(c);
      return tx(c,async(db,a)=>{
        const rows=(await db.query('SELECT object_id FROM shared_media_objects WHERE application_id=$1 AND owner_id=$2 AND NOT EXISTS (SELECT 1 FROM shared_media_holds h WHERE h.application_id=shared_media_objects.application_id AND h.object_id=shared_media_objects.object_id) ORDER BY object_id LIMIT $3 FOR UPDATE',[...a,n])).rows;
        for(const row of rows)await db.query("UPDATE shared_media_objects SET status='deleting' WHERE application_id=$1 AND owner_id=$2 AND object_id=$3",[...a,row.object_id]);
        return rows.map(r=>r.object_id);
      });
    },
    async finishMedia(c){
      if(!oid(c.objectId))throw new TypeError('Invalid media object ID');
      return tx(c,async(db,a)=>(await db.query("DELETE FROM shared_media_objects WHERE application_id=$1 AND owner_id=$2 AND object_id=$3 AND status='deleting'",[...a,c.objectId])).rowCount===1);
    },
    async remaining(c){
      return tx(c,async(db,a)=>{
        const r=(await db.query('SELECT (SELECT count(*) FROM shared_notification_jobs WHERE application_id=$1 AND owner_digest=$3) AS jobs,(SELECT count(*) FROM shared_notification_preferences WHERE application_id=$1 AND owner_digest=$3) AS preferences,(SELECT count(*) FROM shared_media_objects WHERE application_id=$1 AND owner_id=$2) AS media',[...a,c.ownerDigest])).rows[0];
        return {jobs:Number(r.jobs),preferences:Number(r.preferences),media:Number(r.media)};
      });
    }
  };
}
