const validId=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[\x00-\x20\x7f]/.test(v);
function positive(v){return Number.isSafeInteger(v)&&v>0;}
export function createMediaQuotaService({store,applicationId,maxObjects=1000,maxBytes=1024*1024*1024}={}){
 if(!store||!['reserve','commit','release','usage','listEntries'].every(k=>typeof store[k]==='function')||!validId(applicationId)||!positive(maxObjects)||!positive(maxBytes))throw new TypeError('Invalid media quota configuration');
 return Object.freeze({
  applicationId,
  async reserve({ownerId,objectId,estimatedBytes}={}){
   if(!validId(ownerId)||!validId(objectId)||!positive(estimatedBytes)||estimatedBytes>maxBytes)throw new TypeError('Invalid media quota reservation');
   const r=await store.reserve({applicationId,ownerId,objectId,estimatedBytes,maxObjects,maxBytes});
   if(r===false)throw Object.assign(new Error('Media quota exceeded'),{code:'MEDIA_QUOTA_EXCEEDED'});
   if(r!==true)throw new Error('Invalid quota reservation result');
   return true;
  },
  async commit({ownerId,objectId,actualBytes}={}){
   if(!validId(ownerId)||!validId(objectId)||!positive(actualBytes)||actualBytes>maxBytes)throw new TypeError('Invalid media quota commit');
   const r=await store.commit({applicationId,ownerId,objectId,actualBytes,maxBytes});
   if(r!==true)throw new Error('Media quota commit failed');
   return true;
  },
  async release({ownerId,objectId}={}){
   if(!validId(ownerId)||!validId(objectId))throw new TypeError('Invalid media quota release');
   const r=await store.release({applicationId,ownerId,objectId});
   if(r!==true)throw new Error('Media quota release failed');
   return true;
  },
  async findEntry({ownerId,objectId}={}){
   if(!validId(ownerId)||!validId(objectId)||typeof store.findEntry!=='function')throw new TypeError('Invalid quota lookup');
   const r=await store.findEntry({applicationId,ownerId,objectId});
   if(r===null)return null;
   if(!r||r.objectId!==objectId||!positive(r.sizeBytes)||!['reserved','committed'].includes(r.state))throw new Error('Invalid quota lookup result');
   return {objectId,sizeBytes:r.sizeBytes,state:r.state};
  },
  async listEntries({ownerId,afterObjectId=null,limit=50}={}){
   if(!validId(ownerId)||(afterObjectId!==null&&!validId(afterObjectId))||!Number.isInteger(limit)||limit<1||limit>200)throw new TypeError('Invalid media quota inventory page');
   const r=await store.listEntries({applicationId,ownerId,afterObjectId,limit});
   if(!r||!Array.isArray(r.entries)||r.entries.length>limit||typeof r.done!=='boolean'||(r.done?r.nextAfter!==null:(!validId(r.nextAfter)||r.entries.length!==limit||r.entries.at(-1)?.objectId!==r.nextAfter)))throw new Error('Invalid quota inventory result');
   let previous=afterObjectId;
   const entries=r.entries.map(row=>{
    if(!row||!validId(row.objectId)||!positive(row.sizeBytes)||!['reserved','committed'].includes(row.state)||(previous!==null&&row.objectId<=previous))throw new Error('Invalid quota inventory row');
    previous=row.objectId;return {...row};
   });
   return {entries,done:r.done,nextAfter:r.nextAfter};
  },
  async usage({ownerId}={}){
   if(!validId(ownerId))throw new TypeError('Invalid media quota owner');
   const r=await store.usage({applicationId,ownerId});
   if(!r||!Number.isSafeInteger(r.objects)||r.objects<0||!Number.isSafeInteger(r.bytes)||r.bytes<0)throw new Error('Invalid media quota usage');
   return {...r,limits:{objects:maxObjects,bytes:maxBytes},remaining:{objects:Math.max(0,maxObjects-r.objects),bytes:Math.max(0,maxBytes-r.bytes)}};
  }
 });
}
export function createInMemoryMediaQuotaStore(){
 const rows=new Map(),key=(a,o,id)=>a+'\0'+o+'\0'+id;
 return Object.freeze({
  async reserve({applicationId,ownerId,objectId,estimatedBytes,maxObjects,maxBytes}){
   const k=key(applicationId,ownerId,objectId);if(rows.has(k))return false;
   let objects=0,bytes=0;for(const [rk,r] of rows){if(rk.startsWith(applicationId+'\0'+ownerId+'\0')){objects++;bytes+=r.bytes;}}
   if(objects>=maxObjects||bytes+estimatedBytes>maxBytes)return false;
   rows.set(k,{bytes:estimatedBytes,reserved:true});return true;
  },
  async commit({applicationId,ownerId,objectId,actualBytes,maxBytes}){
   const k=key(applicationId,ownerId,objectId),r=rows.get(k);if(!r)return false;
   if(!r.reserved)return r.bytes===actualBytes;
   let bytes=0;for(const [rk,v] of rows)if(rk.startsWith(applicationId+'\0'+ownerId+'\0')&&rk!==k)bytes+=v.bytes;
   if(bytes+actualBytes>maxBytes)return false;
   r.bytes=actualBytes;r.reserved=false;return true;
  },
  async release({applicationId,ownerId,objectId}){rows.delete(key(applicationId,ownerId,objectId));return true;},
  async findEntry({applicationId,ownerId,objectId}){
   const r=rows.get(key(applicationId,ownerId,objectId));
   return r?{objectId,sizeBytes:r.bytes,state:r.reserved?'reserved':'committed'}:null;
  },
  async listEntries({applicationId,ownerId,afterObjectId=null,limit=50}){
   const prefix=applicationId+'\0'+ownerId+'\0';
   const entries=[...rows.entries()].filter(([rk])=>rk.startsWith(prefix)).map(([rk,r])=>({objectId:rk.slice(prefix.length),sizeBytes:r.bytes,state:r.reserved?'reserved':'committed'})).filter(r=>afterObjectId===null||r.objectId>afterObjectId).sort((a,b)=>a.objectId<b.objectId?-1:a.objectId>b.objectId?1:0);
   const page=entries.slice(0,limit);
   return {entries:page,done:entries.length<=limit,nextAfter:entries.length>limit?page.at(-1).objectId:null};
  },
  async usage({applicationId,ownerId}){let objects=0,bytes=0;for(const [rk,r] of rows)if(rk.startsWith(applicationId+'\0'+ownerId+'\0')){objects++;bytes+=r.bytes;}return {objects,bytes};}
 });
}
