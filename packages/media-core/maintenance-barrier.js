// Single-process reference adapter. Not a distributed lock.
const validId=v=>typeof v==='string'&&/^[\x21-\x7e]{1,256}$/.test(v);
export function createLocalMediaMaintenanceBarrier(){
 const scopes=new Map();
 async function run(applicationId,exclusive,work){
  if(!validId(applicationId)||typeof work!=='function')throw new TypeError('Invalid maintenance scope');
  const state=scopes.get(applicationId)??{writers:0,maintenance:false};
  if(state.maintenance||(exclusive&&state.writers>0)){
   const error=new Error('Media maintenance barrier busy');error.code='MEDIA_MAINTENANCE_BUSY';throw error;
  }
  scopes.set(applicationId,state);
  if(exclusive)state.maintenance=true;else state.writers++;
  let active=true;
  const assertHeld=()=>{if(!active)throw new Error('Media maintenance barrier lost');return true;};
  try{return await work(Object.freeze({applicationId,exclusive,assertHeld}));}
  finally{
   active=false;
   if(exclusive)state.maintenance=false;else state.writers--;
   if(!state.maintenance&&state.writers===0)scopes.delete(applicationId);
  }
 }
 return Object.freeze({
  withMutation:(applicationId,work)=>run(applicationId,false,work),
  withMaintenance:(applicationId,work)=>run(applicationId,true,work)
 });
}
