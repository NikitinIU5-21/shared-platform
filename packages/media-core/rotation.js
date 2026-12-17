import {encryptBytes,decryptBytes} from '@nikitiniu5-21/security-core';
import {sniffImage} from './index.js';
const id=(v,max=256)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
export function createMediaRotation({applicationId,store,objectStore,keyProvider,authorize}){
  if(!id(applicationId)||!['rotateOne','countRemaining'].every(k=>typeof store?.[k]==='function')||!['get','replace'].every(k=>typeof objectStore?.[k]==='function')||typeof keyProvider?.getKey!=='function'||typeof keyProvider?.getActiveKey!=='function'||!id(keyProvider.activeKeyId,128)||typeof authorize!=='function')throw new TypeError('Invalid media rotation configuration');
  const targetKeyId=keyProvider.activeKeyId;
  async function scope(input,action){
    if(!id(input?.sourceKeyId,128)||input.sourceKeyId===targetKeyId)throw new TypeError('Invalid media rotation scope');
    const c={applicationId,sourceKeyId:input.sourceKeyId,targetKeyId};
    if(await authorize({...c,action,context:input.context})!==true)throw new Error('Media rotation forbidden');return c;
  }
  return {
    async countRemaining(input){return store.countRemaining(await scope(input,'rotation_count'));},
    async runBatch(input){
      const limit=input?.limit??5;if(!Number.isInteger(limit)||limit<1||limit>20)throw new TypeError('Invalid media rotation limit');
      const c=await scope(input,'rotation_run');let rotated=0;
      for(;rotated<limit;rotated++){
        if(await authorize({...c,action:'rotation_run',context:input.context})!==true)throw new Error('Media rotation forbidden');
        const ok=await store.rotateOne(c,async row=>{
          if(!uuid(row?.objectId)||!id(row.ownerId)||!Number.isSafeInteger(row.sizeBytes)||row.sizeBytes<12||row.sizeBytes>10485760)throw new Error('Invalid media rotation row');
          if(await authorize({...c,action:'rotation_run',objectId:row.objectId,ownerId:row.ownerId,context:input.context})!==true)throw new Error('Media rotation forbidden');
          const locator={applicationId,objectId:row.objectId},context={...locator,ownerId:row.ownerId};
          const envelope=await objectStore.get(locator);
          if(!envelope||![c.sourceKeyId,targetKeyId].includes(envelope.keyId))throw new Error('Unexpected media rotation envelope');
          let key,plain,active;
          try{
            key=keyProvider.getKey(envelope.keyId);
            plain=decryptBytes(envelope,{key,keyId:envelope.keyId,context});
            if(plain.length!==row.sizeBytes||sniffImage(plain)!==row.mimeType)throw new Error('Media rotation integrity check failed');
            active=keyProvider.getActiveKey();
            if(active.keyId!==targetKeyId)throw new Error('Rotation target changed');
            const out=encryptBytes(plain,{key:active.key,keyId:targetKeyId,context});
            // Always replace, including recovery of a previously renamed file, to sync the directory before metadata commit.
            if(await objectStore.replace({...locator,envelope:out})!==true)throw new Error('Media rotation replacement failed');
          }finally{key?.fill(0);plain?.fill(0);active?.key?.fill(0);}
        });
        if(ok===false)break;if(ok!==true)throw new Error('Invalid media rotation result');
      }
      return {rotated,remaining:await store.countRemaining(c)};
    }
  };
}
