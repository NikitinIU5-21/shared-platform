// Process one job. Scheduling, target identity, adapter deadlines and quotas belong to the host.
export function createBackupRetryWorker({spool,router,authorize}={}){
  if(typeof spool?.claim!=='function'||typeof spool?.settle!=='function'||typeof router?.publish!=='function'||typeof authorize!=='function')throw Error('Invalid retry worker configuration');
  return async function step(input={}){
    const c={applicationId:input.applicationId,environment:input.environment,backupId:input.backupId,target:input.target,actor:input.actor};
    const gate=async()=>{if(await authorize({...c,action:'backup_retry_worker'})!==true)throw Error('Backup retry worker denied');};
    await gate();
    const job=await spool.claim({...c,leaseSeconds:input.leaseSeconds});
    if(!job)return {status:'idle'};
    await gate();let verified=false;
    try{
      const r=await router.publish({...c,targets:[c.target],bytes:job.bytes});
      verified=r?.objectId===job.objectId&&r.size===job.size&&r.allVerified===true&&Array.isArray(r.results)&&r.results.length===1&&r.results[0]?.target===c.target&&r.results[0]?.status==='verified';
    }catch{}
    await gate();
    const settled=await spool.settle({...c,jobId:job.jobId,leaseToken:job.leaseToken,verified,retryDelaySeconds:input.retryDelaySeconds});
    return {jobId:job.jobId,status:settled?(verified?'verified':'retry'):'lease-lost',restoreVerified:false};
  };
}
