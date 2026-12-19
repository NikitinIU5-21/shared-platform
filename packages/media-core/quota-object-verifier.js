import {decryptBytes} from '@nikitiniu5-21/security-core';
const id=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[^\x21-\x7e]/.test(v);
export function createQuotaObjectVerifier({applicationId,metadataStore,objectStore,keyProvider,authorize}={}){
 if(!id(applicationId)||typeof metadataStore?.find!=='function'||typeof objectStore?.get!=='function'||typeof keyProvider?.getKey!=='function'||typeof authorize!=='function')throw new TypeError('Invalid verifier');
 return async ({ownerId,objectId,actor}={})=>{
  if(!id(ownerId)||!id(objectId))throw new TypeError('Invalid scope');
  const scope={applicationId,ownerId,objectId,actor,action:'media_quota_verify'};
  const gate=async()=>{if(await authorize(scope)!==true)throw Error('Verification denied');};
  await gate();
  const m=await metadataStore.find(applicationId,objectId);
  if(!m||m.applicationId!==applicationId||m.ownerId!==ownerId||m.objectId!==objectId||m.status!=='active'||!Number.isSafeInteger(m.sizeBytes)||m.sizeBytes<1||m.sizeBytes>10485760)throw Error('Invalid verification metadata');
  const envelope=await objectStore.get({applicationId,objectId});
  if(!envelope||envelope.keyId!==m.keyId||m.rotationTargetKeyId!==undefined)throw Error('Object unavailable or rotation pending');
  await gate();
  let key,bytes;
  try{
   key=keyProvider.getKey(envelope.keyId);
   bytes=decryptBytes(envelope,{key,keyId:envelope.keyId,context:{applicationId,ownerId,objectId}});
   if(bytes.length!==m.sizeBytes)throw Error('Verified size mismatch');
   await gate();
   return {applicationId,ownerId,objectId,sizeBytes:bytes.length,authenticated:true,repairAuthorized:false};
  }finally{if(Buffer.isBuffer(key))key.fill(0);if(Buffer.isBuffer(bytes))bytes.fill(0);}
 };
}
