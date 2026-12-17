import {createHmac} from 'node:crypto';
const id=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[^\x21-\x7e]/.test(v);
const rid=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const oid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
export function createAccountCleanup({applicationId,lookupKey,store,objectStore,authorize,canClean}){
  if(!id(applicationId)||!Buffer.isBuffer(lookupKey)||lookupKey.length!==32||!store||!['removeNotifications','markMediaBatch','finishMedia','remaining'].every(k=>typeof store[k]==='function')||typeof objectStore?.delete!=='function'||typeof authorize!=='function'||typeof canClean!=='function')throw new TypeError('Invalid account cleanup configuration');
  async function scope(input,action){
    if(!input||!id(input.subjectId)||!rid(input.requestId)||(input.applicationId!==undefined&&input.applicationId!==applicationId))throw new TypeError('Invalid cleanup scope');
    const target={applicationId,subjectId:input.subjectId,requestId:input.requestId};
    if(await authorize({...target,action,context:input.context})!==true)throw new Error('Account cleanup forbidden');
    if(await canClean({...target,action,context:input.context})!==true)return null;
    return Object.freeze({...target,ownerKeyTag:createHmac('sha256',lookupKey).update(['notification-owner-key-v1',applicationId].join('\0')).digest('hex'),ownerDigest:createHmac('sha256',lookupKey).update(['notification-owner-v1',applicationId,input.subjectId].join('\0')).digest('hex')});
  }
  const empty=r=>r!==null&&r.jobs===0&&r.preferences===0&&r.media===0;
  return {
    async runBatch(input){
      const limit=input?.limit??25;if(!Number.isInteger(limit)||limit<1||limit>100)throw new TypeError('Invalid cleanup batch size');
      const c=await scope(input,'cleanup');if(!c)return {complete:false,reason:'policy_or_barrier_pending'};
      const jobsRemoved=await store.removeNotifications({...c,limit});
      const objects=await store.markMediaBatch({...c,limit});
      if(!Array.isArray(objects)||objects.length>limit||objects.some(x=>!oid(x)))throw new Error('Invalid cleanup media batch');
      let mediaRemoved=0;
      for(const objectId of objects){
        if(await objectStore.delete({applicationId,objectId})!==true)throw new Error('Private media deletion pending');
        if(await store.finishMedia({...c,objectId})!==true)throw new Error('Media metadata deletion pending');
        mediaRemoved++;
      }
      const remaining=await store.remaining(c);
      return {complete:empty(remaining),jobsRemoved,mediaRemoved,remaining};
    },
    async canErase(input){
      const c=await scope(input,'cleanup_check');return c!==null&&empty(await store.remaining(c));
    }
  };
}
