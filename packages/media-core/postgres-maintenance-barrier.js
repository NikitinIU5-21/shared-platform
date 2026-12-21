import {createHash} from 'node:crypto';
export function createPostgresMediaMaintenanceBarrier(pool){
 if(typeof pool?.connect!=='function')throw new TypeError('Invalid PostgreSQL pool');
 async function run(applicationId,exclusive,work){
  if(typeof applicationId!=='string'||applicationId.length<1||applicationId.length>256||/[^\x21-\x7e]/.test(applicationId)||typeof work!=='function')throw new TypeError('Invalid maintenance scope');
  const key=createHash('sha256').update('shared-platform/media-maintenance/v1:'+applicationId).digest().readBigInt64BE().toString();
  const db=await pool.connect();let active=false,lost=false,discard=false;
  const onError=()=>{lost=true;discard=true;};
  db.on('error',onError);db.on('end',onError);
  const assertHeld=async()=>{
   if(!active||lost)throw new Error('Media maintenance barrier lost');
   try{
    const r=await db.query("SELECT EXISTS (SELECT 1 FROM pg_locks WHERE locktype='advisory' AND pid=pg_backend_pid() AND granted AND classid::bigint=(($1::bigint >> 32) & 4294967295) AND objid::bigint=($1::bigint & 4294967295) AND objsubid=1 AND mode=$2) AS held",[key,exclusive?'ExclusiveLock':'ShareLock']);
    if(lost||r.rows[0]?.held!==true)throw new Error('Media maintenance barrier lost');
    return true;
   }catch(e){lost=true;discard=true;throw e;}
  };
  try{
   const fn=exclusive?'pg_try_advisory_lock':'pg_try_advisory_lock_shared';
   const r=await db.query('SELECT '+fn+'($1::bigint) AS acquired',[key]);
   if(r.rows[0]?.acquired!==true){const e=new Error('Media maintenance barrier busy');e.code='MEDIA_MAINTENANCE_BUSY';throw e;}
   active=true;await assertHeld();
   const result=await work(Object.freeze({applicationId,exclusive,assertHeld}));
   await assertHeld();return result;
  }finally{
   if(active&&!lost){
    try{const fn=exclusive?'pg_advisory_unlock':'pg_advisory_unlock_shared';const r=await db.query('SELECT '+fn+'($1::bigint) AS released',[key]);if(r.rows[0]?.released!==true)discard=true;}catch{discard=true;}
   }
   active=false;db.removeListener('error',onError);db.removeListener('end',onError);db.release(discard);
  }
 }
 return Object.freeze({withMutation:(id,work)=>run(id,false,work),withMaintenance:(id,work)=>run(id,true,work)});
}
