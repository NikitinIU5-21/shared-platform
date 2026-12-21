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
   const record=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
   if((metadata!==null&&!record(metadata))||(object!==null&&(!record(object)||Object.keys(object).length===0)))throw new Error('Uncertain storage response');
   let category;
   if(metadata!==null&&metadata!==undefined&&(!validId(metadata.ownerId)||metadata.ownerId!==ownerId||metadata.applicationId!==applicationId||metadata.objectId!==quota.objectId))category='owner_mismatch';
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

/** Reverse inventory: diagnostic only; not a consistent snapshot without an external fence. */
export function createMediaQuotaReverseAudit({quotaService,metadataStore,authorize,canMaintain}={}){
 if(!quotaService||!validId(quotaService.applicationId)||typeof quotaService.findEntry!=='function'||typeof metadataStore?.listOwnerIdsPage!=='function'||typeof metadataStore.find!=='function'||typeof authorize!=='function'||typeof canMaintain!=='function')throw new TypeError('Invalid reverse audit configuration');
 const applicationId=quotaService.applicationId;
 const uuid=v=>typeof v==='string'&&v.length===36&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v);
 return async function run({ownerId,actor,after=null,limit=50}={}){
  if(!validId(ownerId)||(after!==null&&!uuid(after))||!Number.isInteger(limit)||limit<1||limit>100)throw new TypeError('Invalid reverse audit scope');
  const scope={applicationId,ownerId,actor,action:'media_quota_audit'};
  async function gate(){if(await authorize({...scope})!==true||await canMaintain({...scope})!==true)throw new Error('Media quota audit denied');}
  await gate();
  const ids=await metadataStore.listOwnerIdsPage({applicationId,ownerId,after,limit:limit+1});
  if(!Array.isArray(ids)||ids.length>limit+1)throw new Error('Invalid metadata inventory');
  let previous=after;
  for(const id of ids){if(!uuid(id)||(previous!==null&&id<=previous))throw new Error('Invalid metadata inventory order');previous=id;}
  const entries=[];
  for(const objectId of ids.slice(0,limit)){
   await gate();
   const m=await metadataStore.find(applicationId,objectId);
   if(!m||m.applicationId!==applicationId||m.ownerId!==ownerId||m.objectId!==objectId||!positive(m.sizeBytes)||!['active','deleting'].includes(m.status))throw new Error('Metadata inventory changed or invalid');
   const q=await quotaService.findEntry({ownerId,objectId});
   entries.push({objectId,metadataSizeBytes:m.sizeBytes,category:q?'quota_present':m.status==='deleting'?'deleting_without_quota':'metadata_without_quota'});
  }
  await gate();
  const done=ids.length<=limit;
  return {entries,done,nextAfter:done?null:entries.at(-1).objectId,repairPerformed:false};
 };
}
