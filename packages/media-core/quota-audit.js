const validId=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[^\x21-\x7e]/.test(v);
const positive=v=>Number.isSafeInteger(v)&&v>0;
const categories=['consistent','reservation_commit_pending','orphan_quota_entry','orphan_object','missing_object','deletion_release_pending','deletion_pending','owner_mismatch','invalid_metadata','size_mismatch'];
export function createMediaQuotaAudit({quotaService,objectStore,metadataStore,authorize,canMaintain}={}){
 if(!quotaService||!validId(quotaService.applicationId)||typeof quotaService.listEntries!=='function'||
   !objectStore||typeof objectStore.get!=='function'||!metadataStore||typeof metadataStore.find!=='function'||
   typeof authorize!=='function'||typeof canMaintain!=='function')throw new TypeError('Invalid media quota audit configuration');
 const applicationId=quotaService.applicationId;
 return async function run({ownerId,actor,afterObjectId=null,limit=50}={}){
  if(!validId(ownerId)||(afterObjectId!==null&&!validId(afterObjectId))||!Number.isInteger(limit)||limit<1||limit>100)throw new TypeError('Invalid media quota audit scope');
  const scope={applicationId,ownerId,actor,action:'media_quota_audit'};
  async function gate(){if(await authorize({...scope})!==true||await canMaintain({...scope})!==true)throw new Error('Media quota audit denied');}
  await gate();
  const page=await quotaService.listEntries({ownerId,afterObjectId,limit});
  const counts=Object.fromEntries(categories.map(k=>[k,0]));
  const entries=[];
  for(const quota of page.entries){
   await gate();
   const metadata=await metadataStore.find(applicationId,quota.objectId);
   const object=await objectStore.get({applicationId,objectId:quota.objectId});
   let category;
   if(metadata!==null&&metadata!==undefined&&(!validId(metadata.ownerId)||metadata.ownerId!==ownerId||metadata.applicationId!==applicationId))category='owner_mismatch';
   else if(!metadata&&!object)category='orphan_quota_entry';
   else if(!metadata&&object)category='orphan_object';
   else if(metadata&&(!['active','deleting'].includes(metadata.status)||!positive(metadata.sizeBytes)))category='invalid_metadata';
   else if(metadata.status==='deleting'&&!object)category='deletion_release_pending';
   else if(metadata.status==='deleting'&&object)category='deletion_pending';
   else if(metadata.status==='active'&&!object)category='missing_object';
   else if(quota.state==='reserved')category=metadata.sizeBytes===quota.sizeBytes?'reservation_commit_pending':'size_mismatch';
   else if(metadata.sizeBytes!==quota.sizeBytes)category='size_mismatch';
   else category='consistent';
   counts[category]++;
   entries.push({objectId:quota.objectId,state:quota.state,sizeBytes:quota.sizeBytes,category,
    ...(metadata&&Number.isSafeInteger(metadata.sizeBytes)?{metadataSizeBytes:metadata.sizeBytes}:{})});
  }
  await gate();
  return {applicationId,ownerId,entries,counts,done:page.done,nextAfter:page.nextAfter,
   clean:Object.entries(counts).every(([key,value])=>key==='consistent'||value===0),
   repairPerformed:false,retirementAuthorized:false};
 };
}
