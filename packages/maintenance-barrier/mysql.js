// Requires InnoDB shared_maintenance_scope table. Work must use this connection.
export function createMysqlMaintenanceBarrier({pool,authorize}){
 if(typeof pool?.getConnection!=='function'||typeof authorize!=='function')throw new TypeError('Invalid maintenance dependencies');
 async function run(scope,work,exclusive){
  for(const v of [scope.applicationId,scope.workspaceId])if(typeof v!=='string'||!v.length||v.length>128||/[^\x21-\x7e]/.test(v))throw new TypeError('Invalid maintenance scope');
  if(typeof work!=='function')throw new TypeError('Maintenance work required');
  if(await authorize({...scope,action:exclusive?'maintenance.exclusive':'maintenance.shared'})!==true)throw Error('Maintenance denied');
  const db=await pool.getConnection();let reusable=false;
  try{
   await db.beginTransaction();
   const [rows]=await db.query('SELECT application_id FROM shared_maintenance_scope WHERE application_id=? AND workspace_id=? '+(exclusive?'FOR UPDATE NOWAIT':'FOR SHARE NOWAIT'),[scope.applicationId,scope.workspaceId]);
   if(rows.length!==1)throw Error('Maintenance scope not provisioned');
   const result=await work(db);
   await db.commit();reusable=true;return result;
  }catch(error){
   try{await db.rollback();reusable=true;}catch{}
   throw error;
  }finally{if(reusable)db.release();else db.destroy();}
 }
 return Object.freeze({withSharedTransaction:(scope,work)=>run(scope,work,false),withExclusiveTransaction:(scope,work)=>run(scope,work,true)});
}
