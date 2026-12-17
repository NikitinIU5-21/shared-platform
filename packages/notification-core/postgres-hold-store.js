const id=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[^\x21-\x7e]/.test(v);
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function args(c,withHold=false){if(!c||!id(c.applicationId)||!hex(c.jobId)||(withHold&&!hex(c.holdId)))throw new TypeError('Invalid hold scope');return [c.applicationId,c.jobId];}
export function createPostgresNotificationHoldStore(pool){
  if(typeof pool?.connect!=='function'||typeof pool?.query!=='function')throw new TypeError('Expected PostgreSQL pool');
  return {
    async place(c){
      const a=args(c,true),db=await pool.connect();try{
        await db.query('BEGIN');
        const row=(await db.query('SELECT status FROM shared_notification_jobs WHERE application_id=$1 AND job_id=$2 FOR UPDATE',a)).rows[0];
        if(!row||!['sent','failed'].includes(row.status)){await db.query('COMMIT');return null;}
        const n=Number((await db.query('SELECT count(*) AS n FROM shared_notification_holds WHERE application_id=$1 AND job_id=$2',a)).rows[0].n);
        if(n>=100)throw new Error('Notification hold limit exceeded');
        const r=(await db.query('INSERT INTO shared_notification_holds(application_id,job_id,hold_id,created_at) VALUES($1,$2,$3,floor(extract(epoch from clock_timestamp()))::bigint) RETURNING created_at',[...a,c.holdId])).rows[0];
        await db.query('COMMIT');return {holdId:c.holdId,createdAt:Number(r.created_at)};
      }catch(e){try{await db.query('ROLLBACK');}catch{}throw e;}finally{db.release();}
    },
    async release(c){const a=args(c,true);return (await pool.query('DELETE FROM shared_notification_holds WHERE application_id=$1 AND job_id=$2 AND hold_id=$3',[...a,c.holdId])).rowCount===1;},
    async list(c){return (await pool.query('SELECT hold_id,created_at FROM shared_notification_holds WHERE application_id=$1 AND job_id=$2 ORDER BY created_at,hold_id',args(c))).rows.map(r=>({holdId:r.hold_id,createdAt:Number(r.created_at)}));}
  };
}
