// Synthetic single-process adapter only. Not a distributed or production fence.
export function createMemoryMaintenanceBarrier({authorize}){
 if(typeof authorize!=='function')throw new TypeError('Maintenance authorization required');
 const locks=new Map();
 const key=s=>{
  for(const v of [s.applicationId,s.workspaceId])if(typeof v!=='string'||!v.length||v.length>128||/[^\x21-\x7e]/.test(v))throw new TypeError('Invalid maintenance scope');
  return JSON.stringify([s.applicationId,s.workspaceId]);
 };
 async function acquire(scope,exclusive){
  const k=key(scope);
  if(await authorize({...scope,action:exclusive?'maintenance.exclusive':'maintenance.shared'})!==true)throw Error('Maintenance denied');
  const state=locks.get(k)||{readers:0,exclusive:false};
  if(state.exclusive||(exclusive&&state.readers))throw Error('Maintenance busy');
  if(exclusive)state.exclusive=true;else state.readers++;
  locks.set(k,state);
  let active=true;
  return Object.freeze({
   async assertHeld(){if(!active)throw Error('Maintenance lease closed');return true;},
   async release(){if(!active)return;active=false;if(exclusive)state.exclusive=false;else state.readers--;if(!state.exclusive&&!state.readers)locks.delete(k);}
  });
 }
 return Object.freeze({
  async acquireExclusive(scope){return acquire(scope,true);},
  async withShared(scope,work){if(typeof work!=='function')throw new TypeError('Maintenance work required');const lease=await acquire(scope,false);try{return await work();}finally{await lease.release();}}
 });
}
