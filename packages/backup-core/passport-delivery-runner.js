const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=(v,max)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
const check=v=>{if(!v)throw Error('Invalid passport delivery runner input');};
// Host invokes one bounded target delivery tick; the PostgreSQL recovery
// guard holds the same scope lock as retention during remote publication.
export function createPassportDeliveryRunner({jobs,distributor,authorize,withRecoveryGuard}={}){
  check(typeof jobs?.claim==='function'&&typeof jobs?.active==='function'&&typeof jobs?.settle==='function'&&typeof distributor?.publish==='function'&&[authorize,withRecoveryGuard].every(f=>typeof f==='function'));
  return async function tick(v={}){
    const base={applicationId:v.applicationId,environment:v.environment},actor=v.actor,leaseSeconds=v.leaseSeconds??300,retryDelaySeconds=v.retryDelaySeconds??60;
    check(id(base.applicationId,256)&&id(base.environment,128)&&Number.isInteger(leaseSeconds)&&leaseSeconds>=5&&leaseSeconds<=3600&&Number.isInteger(retryDelaySeconds)&&retryDelaySeconds>=1&&retryDelaySeconds<=86400);
    async function gate(c){if(await authorize({...c,actor,action:'backup_passport_job_run'})!==true)throw Error('Passport delivery runner denied');}
    await gate(base);
    const job=await jobs.claim({...base,actor,leaseSeconds});
    if(!job)return {status:'idle'};
    check(job.applicationId===base.applicationId&&job.environment===base.environment&&hex(job.backupId)&&hex(job.leaseToken)&&hex(job.digest)&&typeof job.target==='string'&&/^[a-z][a-z0-9_-]{0,63}$/.test(job.target)&&Buffer.isBuffer(job.bytes));
    const c={...base,backupId:job.backupId,actor},lease={...c,leaseToken:job.leaseToken,target:job.target,retryDelaySeconds};
    const result=status=>({backupId:job.backupId,target:job.target,status,restoreVerified:false});
    async function active(){await gate(c);return await jobs.active(lease)===true;}
    if(!await active())return result('lease-lost');
    let proof=null;
    try{
      await withRecoveryGuard(c,async assertActive=>{
        await assertActive();if(!await active())throw Error('Lease lost');
        const p=await distributor.publish({...c,bytes:job.bytes,targets:[job.target]});
        await assertActive();if(!await active())throw Error('Lease lost');
        if(p?.allVerified===true&&p.digest===job.digest&&p.size===job.bytes.length&&p.results?.length===1&&p.results[0]?.target===job.target&&p.results[0]?.status==='verified')proof=p;
      });
    }catch{proof=null;}
    if(!await active())return result('lease-lost');
    const state=await jobs.settle({...lease,result:proof});
    return result(state===false?'lease-lost':state==='completed'?'completed':state==='blocked'?'blocked':proof?'progress':'retry');
  };
}
