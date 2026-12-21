import {createHash} from 'node:crypto';
export function createMysqlMediaMaintenanceBarrier(pool){
 if(typeof pool?.getConnection!=='function')throw new TypeError('Invalid MySQL pool');
 async function run(applicationId,exclusive,work){
  if(typeof applicationId!=='string'||applicationId.length<1||applicationId.length>256||/[^\x21-\x7e]/.test(applicationId)||typeof work!=='function')throw new TypeError('Invalid maintenance scope');
  const key=createHash('sha256').update('shared-platform/media-maintenance/v1:'+applicationId).digest('hex');
  const db=await pool.getConnection();let active=false,discard=true;
  const assertHeld=async()=>{
   if(!active)throw Error('Media maintenance barrier lost');
   const [rows]=await db.execute('SELECT IS_USED_LOCK(?) = CONNECTION_ID() AS held',[key]);
   if(rows[0]?.held!==1)throw Error('Media maintenance barrier lost');
   return true;
  };
  try{
   const [rows]=await db.execute('SELECT GET_LOCK(?,0) AS acquired',[key]);
   if(rows[0]?.acquired===0){discard=false;const e=Error('Media maintenance barrier busy');e.code='MEDIA_MAINTENANCE_BUSY';throw e;}
   if(rows[0]?.acquired!==1)throw Error('Media maintenance lock failed');
   active=true;await assertHeld();
   const result=await work(Object.freeze({applicationId,exclusive,assertHeld}));
   await assertHeld();return result;
  }finally{
   if(active){
    active=false;
    try{const [rows]=await db.execute('SELECT RELEASE_LOCK(?) AS released',[key]);discard=rows[0]?.released!==1;}catch{discard=true;}
   }
   if(discard)db.destroy();else db.release();
  }
 }
 return Object.freeze({withMutation:(id,work)=>run(id,false,work),withMaintenance:(id,work)=>run(id,true,work)});
}
