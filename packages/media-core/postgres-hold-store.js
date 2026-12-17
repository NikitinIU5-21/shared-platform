const id=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[^\x21-\x7e]/.test(v);
const oid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v);
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function args(c,withHold=false){if(!c||!id(c.applicationId)||!oid(c.objectId)||(withHold&&!hex(c.holdId)))throw new TypeError('Invalid hold scope');return [c.applicationId,c.objectId];}
export function createPostgresMediaHoldStore(pool){
  if(typeof pool?.connect!=='function'||typeof pool?.query!=='function')throw new TypeError('Expected PostgreSQL pool');
  return {
    async place(c){
      const a=args(c,true),db=await pool.connect();try{
        await db.query('BEGIN');
        const row=(await db.query('SELECT status FROM shared_media_objects WHERE application_id=$1 AND object_id=$2 FOR UPDATE',a)).rows[0];
        if(!row||row.status!=='active'){await db.query('COMMIT');return null;}
        const n=Number((await db.query('SELECT count(*) AS n FROM shared_media_holds WHERE application_id=$1 AND object_id=$2',a)).rows[0].n);
        if(n>=100)throw new Error('Media hold limit exceeded');
        const r=(await db.query('INSERT INTO shared_media_holds(application_id,object_id,hold_id,created_at) VALUES($1,$2,$3,floor(extract(epoch from clock_timestamp()))::bigint) RETURNING created_at',[...a,c.holdId])).rows[0];
        await db.query('COMMIT');return {holdId:c.holdId,createdAt:Number(r.created_at)};
      }catch(e){try{await db.query('ROLLBACK');}catch{}throw e;}finally{db.release();}
    },
    async release(c){const a=args(c,true);return (await pool.query('DELETE FROM shared_media_holds WHERE application_id=$1 AND object_id=$2 AND hold_id=$3',[...a,c.holdId])).rowCount===1;},
    async list(c){return (await pool.query('SELECT hold_id,created_at FROM shared_media_holds WHERE application_id=$1 AND object_id=$2 ORDER BY created_at,hold_id',args(c))).rows.map(r=>({holdId:r.hold_id,createdAt:Number(r.created_at)}));}
  };
}
