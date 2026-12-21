// Advisory page only. Never grants permission to mutate.
export function createQuotaRecoveryPlan({applicationId,barrier,audit,reverseAudit,authorize,hasHold,verifyObject}={}){
 if(typeof applicationId!=='string'||!applicationId||typeof barrier?.withMaintenance!=='function'||![audit,reverseAudit,authorize,hasHold].every(f=>typeof f==='function'))throw new TypeError('Invalid recovery planner');
 if(verifyObject!==undefined&&typeof verifyObject!=='function')throw new TypeError('Invalid object verifier');
 return async function plan({ownerId,actor,afterObjectId=null,after=null,limit=50}={}){
  if(typeof ownerId!=='string'||!ownerId||!Number.isInteger(limit)||limit<1||limit>100)throw new TypeError('Invalid recovery scope');
  const scope={applicationId,ownerId,actor,action:'media_quota_recovery_plan'};
  const gate=async()=>{if(await authorize(scope)!==true)throw Error('Recovery plan denied');};
  await gate();
  return barrier.withMaintenance(applicationId,async lease=>{
   const check=async()=>{await gate();if(await lease.assertHeld()!==true)throw Error('Maintenance barrier lost');};
   await check();
   const forward=await audit({ownerId,actor,afterObjectId,limit});
   await check();
   const reverse=await reverseAudit({ownerId,actor,after,limit});
   const candidates=[];
   let potentialObjects=0,potentialBytes=0,unestimated=0;
   for(const [direction,page] of [['quota',forward],['metadata',reverse]]){
    if(!Array.isArray(page?.entries)||page.entries.length>limit||page.repairPerformed!==false)throw Error('Invalid audit page');
    for(const entry of page.entries){
     await check();
     if(typeof entry.objectId!=='string'||typeof entry.category!=='string')throw Error('Invalid audit entry');
     if(['consistent','quota_present'].includes(entry.category))continue;
     const held=await hasHold({...scope,objectId:entry.objectId});
     if(typeof held!=='boolean')throw Error('Hold status unavailable');
     let delta=null;
     if(!held&&direction==='quota'&&entry.category==='reservation_commit_pending'&&Number.isSafeInteger(entry.sizeBytes)&&entry.sizeBytes>0&&entry.metadataSizeBytes===entry.sizeBytes)delta={objects:0,bytes:0};
     if(!held&&direction==='metadata'&&entry.category==='metadata_without_quota'&&Number.isSafeInteger(entry.metadataSizeBytes)&&entry.metadataSizeBytes>0)delta={objects:1,bytes:entry.metadataSizeBytes};
     let authenticated=false;
     if(delta&&verifyObject){
      await check();
      const verified=await verifyObject({ownerId,objectId:entry.objectId,actor});
      await check();
      if(verified?.authenticated!==true||verified.applicationId!==applicationId||verified.ownerId!==ownerId||verified.objectId!==entry.objectId||verified.sizeBytes!==entry.metadataSizeBytes||verified.repairAuthorized!==false)throw Error('Invalid object verification');
      authenticated=true;
     }
     if(delta){potentialObjects+=delta.objects;potentialBytes+=delta.bytes;if(!Number.isSafeInteger(potentialBytes))throw Error('Recovery estimate overflow');}
     else if(!held)unestimated++;
     candidates.push({direction,objectId:entry.objectId,category:entry.category,disposition:held?'protected':'manual_review',delta,authenticated});
    }
   }
   await check();
   return {applicationId,ownerId,candidates,estimate:{potentialObjects,potentialBytes,unestimated,complete:false},forward:{done:forward.done,nextAfter:forward.nextAfter},reverse:{done:reverse.done,nextAfter:reverse.nextAfter},dryRun:true,repairPerformed:false,repairAuthorized:false};
  });
 };
}
