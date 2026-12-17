const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=(v,max)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
// Resolve the immutable profile inside the trusted host; never accept source callbacks from a remote user.
export function createBackupCaptureScheduleRunner({schedules,catalog,deliveryJobs,capture,resolveProfile,authorize}={}){
  if(!['claim','active','replaceReserved','settle'].every(k=>typeof schedules?.[k]==='function')||typeof catalog?.read!=='function'||typeof deliveryJobs?.enqueue!=='function'||![capture,resolveProfile,authorize].every(f=>typeof f==='function'))throw Error('Invalid backup capture schedule runner');
  return async function tick(v={}){
    const c={applicationId:v.applicationId,environment:v.environment},actor=v.actor,leaseSeconds=v.leaseSeconds??900,retryDelaySeconds=v.retryDelaySeconds??60;
    if(!id(c.applicationId,256)||!id(c.environment,128)||!Number.isInteger(leaseSeconds)||leaseSeconds<5||leaseSeconds>3600||!Number.isInteger(retryDelaySeconds)||retryDelaySeconds<1||retryDelaySeconds>3600)throw Error('Invalid backup capture schedule tick');
    const gate=async scope=>{if(await authorize({...scope,actor,action:'backup_schedule_run'})!==true)throw Error('Backup capture schedule runner denied');};
    await gate(c);
    const job=await schedules.claim({...c,actor,leaseSeconds});if(!job)return {status:'idle'};
    if(job.applicationId!==c.applicationId||job.environment!==c.environment||!hex(job.profileId)||!hex(job.backupId)||!hex(job.leaseToken))throw Error('Invalid claimed backup capture schedule');
    let backupId=job.backupId;
    const scoped=()=>({...c,backupId}),lease=()=>({...scoped(),actor,leaseToken:job.leaseToken});
    const result=status=>({backupId,status,restoreVerified:false});
    const guard=async()=>{await gate(scoped());return await schedules.active(lease())===true;};
    async function settle(queued){if(!await guard())return result('lease-lost');return await schedules.settle({...lease(),queued,retryDelaySeconds})===true?result(queued?'queued':'retry'):result('lease-lost');}
    if(!await guard())return result('lease-lost');
    let saved;try{saved=await catalog.read({...scoped(),actor});}catch{return settle(false);}
    if(!await guard())return result('lease-lost');
    if(saved?.state==='reserved'){
      // An interrupted capture cannot regenerate the same encrypted chunks. Allocate a new attempt.
      let replaced;try{replaced=await schedules.replaceReserved(lease());}catch{return settle(false);}
      if(!replaced)return result('lease-lost');
      if(!hex(replaced.backupId)||replaced.backupId===backupId)throw Error('Invalid replacement backup ID');
      backupId=replaced.backupId;saved=null;
    }
    if(!await guard())return result('lease-lost');
    if(!saved){
      let plan;try{plan=await resolveProfile({...scoped(),actor,profileId:job.profileId,revision:job.revision});}catch{return settle(false);}
      if(plan?.profileId!==job.profileId||!Array.isArray(plan.targets)||!Array.isArray(plan.sources))return settle(false);
      if(!await guard())return result('lease-lost');
      try{const r=await capture({...scoped(),actor,targets:plan.targets,sources:plan.sources});if(r?.status!=='staged')return settle(false);}catch{return settle(false);}
    }else if(!['pinned','recorded'].includes(saved.state))return settle(false);
    // Replay after capture/pin or delivery enqueue crashes: re-use the pinned ID.
    if(!await guard())return result('lease-lost');
    try{const r=await deliveryJobs.enqueue({...scoped(),actor});if(!['queued','exists'].includes(r?.status)||r.backupId!==backupId)return settle(false);}catch{return settle(false);}
    return settle(true);
  };
}
