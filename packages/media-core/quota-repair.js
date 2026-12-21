// Trusted server-side operation; no deletion, no bulk repair.
const id=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[^\x21-\x7e]/.test(v);
export function createQuotaRepair({applicationId,barrier,quotaService,verifyObject,authorize,hasHold,audit}={}){
 if(!id(applicationId)||quotaService?.applicationId!==applicationId||typeof barrier?.withMaintenance!=='function'||![verifyObject,authorize,hasHold,quotaService.findEntry,quotaService.reserve,quotaService.commit].every(f=>typeof f==='function'))throw new TypeError('Invalid quota repair configuration');
 if(audit!==undefined&&typeof audit!=='function')throw new TypeError('Invalid audit writer');
 return async ({ownerId,objectId,actor,approved=false}={})=>{
  if(!id(ownerId)||!id(objectId)||approved!==true)throw Error('Explicit repair approval required');
  const scope={applicationId,ownerId,objectId,actor,action:'media_quota_repair'};
  const gate=async()=>{if(await authorize(scope)!==true)throw Error('Repair denied');};
  await gate();
  return barrier.withMaintenance(applicationId,async lease=>{
   const check=async()=>{await gate();if(await lease.assertHeld()!==true)throw Error('Maintenance barrier lost');if(await hasHold(scope)!==false)throw Error('Object protected or hold unknown');};
   await check();
   const v=await verifyObject({ownerId,objectId,actor});
   if(v?.authenticated!==true||v.applicationId!==applicationId||v.ownerId!==ownerId||v.objectId!==objectId||v.repairAuthorized!==false||!Number.isSafeInteger(v.sizeBytes)||v.sizeBytes<1||v.sizeBytes>10485760)throw Error('Invalid verification evidence');
   await check();
   const q=await quotaService.findEntry({ownerId,objectId});
   if(q!==null&&(q.sizeBytes!==v.sizeBytes||q.objectId!==objectId||!['reserved','committed'].includes(q.state)))throw Error('Quota conflict');
   await check();
   if(q?.state==='committed')return {applicationId,ownerId,objectId,changed:false,state:'committed'};
   if(!audit)throw Error('Repair audit writer required');
   const event={applicationId,ownerId,objectId,action:'media_quota_repair',actor};
   if(await audit({...event,phase:'started'})!==true)throw Error('Repair audit unavailable');
   try{
   await check();
   if(q===null){
    if(await quotaService.reserve({ownerId,objectId,estimatedBytes:v.sizeBytes})!==true)throw Error('Reservation failed');
   }
   // On interruption retain reservation; retry must reauthenticate and reauthorize.
   await check();
   if(await quotaService.commit({ownerId,objectId,actualBytes:v.sizeBytes})!==true)throw Error('Commit failed');
   await check();
   if(await audit({...event,phase:'committed'})!==true)throw Error('Repair audit unavailable');
   return {applicationId,ownerId,objectId,changed:true,state:'committed'};
   }catch(error){try{await audit({...event,phase:'outcome_unknown'});}catch{}throw error;}
  });
 };
}
