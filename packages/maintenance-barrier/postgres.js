// Work must use the supplied transaction connection exclusively.
export function createPostgresMaintenanceBarrier({pool,authorize}){
 if(typeof pool?.connect!=='function'||typeof authorize!=='function')throw new TypeError('Invalid maintenance dependencies');
 async function run(scope,work,exclusive){
  for(const v of [scope.applicationId,scope.workspaceId])if(typeof v!=='string'||!v.length||v.length>128||/[^\x21-\x7e]/.test(v))throw new TypeError('Invalid maintenance scope');
  if(typeof work!=='function')throw new TypeError('Maintenance work required');
  if(await authorize({...scope,action:exclusive?'maintenance.exclusive':'maintenance.shared'})!==true)throw Error('Maintenance denied');
  const db=await pool.connect();
  let discard=true;
  try{
   await db.query('BEGIN');
   const sql=exclusive?'SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS ok':'SELECT pg_try_advisory_xact_lock_shared(hashtextextended($1,0)) AS ok';
   const key=JSON.stringify(['shared-maintenance-v1',scope.applicationId,scope.workspaceId]);
   if((await db.query(sql,[key])).rows[0].ok!==true)throw Error('Maintenance busy');
   const result=await work(db);
   await db.query('COMMIT');discard=false;return result;
  }catch(error){
   try{await db.query('ROLLBACK');discard=false;}catch{}
   throw error;
  }finally{db.release(discard);}
 }
 return Object.freeze({withSharedTransaction:(scope,work)=>run(scope,work,false),withExclusiveTransaction:(scope,work)=>run(scope,work,true)});
}
