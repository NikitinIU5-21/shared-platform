const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=(v,max)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
function targets(v){if(!Array.isArray(v)||v.length<1||v.length>32||new Set(v).size!==v.length||v.some(x=>typeof x!=='string'||!/^[a-z][a-z0-9_-]{0,63}$/.test(x)))throw Error('Invalid backup delivery targets');return v;}
// Host calls one tick at a time for a configured app/environment. No source capture or timers.
export function createBackupDeliveryRunner({jobs,catalog,chunkWorker,coordinator,authorize}={}){
  if(typeof jobs?.claim!=='function'||typeof jobs?.active!=='function'||typeof jobs?.settle!=='function'||typeof catalog?.read!=='function'||![chunkWorker,coordinator,authorize].every(f=>typeof f==='function'))throw Error('Invalid backup delivery runner configuration');
  return async function tick(v={}){
    const base={applicationId:v.applicationId,environment:v.environment},actor=v.actor;
    const leaseSeconds=v.leaseSeconds??300,chunkLeaseSeconds=v.chunkLeaseSeconds??60,retryDelaySeconds=v.retryDelaySeconds??60,progressDelaySeconds=v.progressDelaySeconds??1;
    if(!id(base.applicationId,256)||!id(base.environment,128)||!Number.isInteger(leaseSeconds)||leaseSeconds<5||leaseSeconds>3600||!Number.isInteger(chunkLeaseSeconds)||chunkLeaseSeconds<5||chunkLeaseSeconds>3600||!Number.isInteger(retryDelaySeconds)||retryDelaySeconds<1||retryDelaySeconds>3600||!Number.isInteger(progressDelaySeconds)||progressDelaySeconds<1||progressDelaySeconds>3600)throw Error('Invalid backup delivery tick');
    const gate=async c=>{if(await authorize({...c,actor,action:'backup_delivery_run'})!==true)throw Error('Backup delivery runner denied');};
    await gate(base);
    const job=await jobs.claim({...base,actor,leaseSeconds});
    if(!job)return {status:'idle'};
    if(job.applicationId!==base.applicationId||job.environment!==base.environment||!hex(job.backupId)||!hex(job.leaseToken)||!hex(job.manifestId))throw Error('Invalid claimed backup delivery job');
    const c={...base,backupId:job.backupId},lease={...c,actor,leaseToken:job.leaseToken};
    const guard=async()=>{await gate(c);return await jobs.active(lease)===true;};
    const result=status=>({backupId:c.backupId,status,restoreVerified:false});
    async function settle(completed,delay,status){
      if(!await guard())return result('lease-lost');
      return await jobs.settle({...lease,completed,retryDelaySeconds:delay})===true?result(status):result('lease-lost');
    }
    if(!await guard())return result('lease-lost');
    let saved;
    try{saved=await catalog.read({...c,actor});}catch{return settle(false,retryDelaySeconds,'retry');}
    if(!await guard())return result('lease-lost');
    if(saved?.pin?.reference?.objectId!==job.manifestId)return settle(false,retryDelaySeconds,'retry');
    if(saved.state==='recorded')return saved.result?.allVerified===true?settle(true,retryDelaySeconds,'completed'):settle(false,retryDelaySeconds,'retry');
    if(saved.state!=='pinned')return settle(false,retryDelaySeconds,'retry');
    let all;
    try{
      all=targets(saved.targets);const eligible=targets(saved.pin.eligibleTargets);
      if(eligible.length!==all.length||!all.every(t=>eligible.includes(t)))throw Error('Invalid pinned targets');
    }catch{return settle(false,retryDelaySeconds,'retry');}
    let idle=true,progress=false,failed=false;
    for(const target of all){
      if(!await guard())return result('lease-lost');
      let r;try{r=await chunkWorker({...c,actor,target,leaseSeconds:chunkLeaseSeconds,retryDelaySeconds});}catch{r={status:'retry'};}
      if(r?.status!=='idle')idle=false;
      if(r?.status==='verified')progress=true;
      else if(r?.status!=='idle')failed=true;
    }
    // Completion is expensive: only try when no due fragment was claimed in this tick.
    // Idle does not imply delivered: coordinator must authenticate remote bytes itself.
    if(idle){
      if(!await guard())return result('lease-lost');
      let r;try{r=await coordinator({...c,actor,leaseToken:job.leaseToken});}catch{return settle(false,retryDelaySeconds,'retry');}
      if(r?.status==='recorded'&&r.result?.allVerified===true&&r.result.reference?.objectId===job.manifestId)return settle(true,retryDelaySeconds,'completed');
      if(r?.status==='progress'&&r.manifestId===job.manifestId)return settle(false,progressDelaySeconds,'progress');
      return settle(false,retryDelaySeconds,'retry');
    }
    return settle(false,failed?retryDelaySeconds:progressDelaySeconds,progress?'progress':'retry');
  };
}
