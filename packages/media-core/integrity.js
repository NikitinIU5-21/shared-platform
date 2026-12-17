import {decryptBytes} from '@nikitiniu5-21/security-core';
import {sniffImage} from './index.js';
const id=(v,max=256)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
const result=(status,verified=false,usesKey=null)=>({status,verified,usesKey});
// Point-in-time inspection of a known object, never a retirement authorization.
export function createMediaIntegrityInspector({applicationId,metadataStore,objectStore,keyProvider,authorize}={}){
  if(!id(applicationId)||typeof metadataStore?.find!=='function'||typeof objectStore?.get!=='function'||typeof keyProvider?.getKey!=='function'||typeof authorize!=='function')throw new TypeError('Invalid media inspection configuration');
  return async function inspect({objectId,keyId,actor}={}){
    if(!uuid(objectId)||!id(keyId,128))throw new TypeError('Invalid inspection scope');
    const scope={applicationId,objectId,keyId};
    if(await authorize({...scope,action:'integrity_inspect',actor})!==true)throw new Error('Media inspection denied');
    let row;
    try{row=await metadataStore.find(applicationId,objectId);}catch{return result('metadata_unavailable');}
    if(!row)return result('metadata_missing');
    if(row.applicationId!==applicationId||row.objectId!==objectId||!id(row.ownerId)||!id(row.keyId,128)||!['active','deleting'].includes(row.status)||!Number.isSafeInteger(row.sizeBytes)||row.sizeBytes<12||row.sizeBytes>10485760||!['image/jpeg','image/png','image/webp'].includes(row.mimeType)||(row.rotationTargetKeyId!=null&&(!id(row.rotationTargetKeyId,128)||row.rotationTargetKeyId===row.keyId)))return result('metadata_invalid');
    if(await authorize({...scope,action:'integrity_inspect',actor,ownerId:row.ownerId})!==true)throw new Error('Media inspection denied');
    let envelope;
    try{envelope=await objectStore.get({applicationId,objectId});}catch{return result('object_unavailable');}
    if(!envelope)return result('object_missing');
    if(!id(envelope.keyId,128)||![row.keyId,row.rotationTargetKeyId].includes(envelope.keyId))return result('key_mismatch');
    let key,plain;
    try{key=keyProvider.getKey(envelope.keyId);}catch{return result('key_unavailable');}
    try{
      plain=decryptBytes(envelope,{key,keyId:envelope.keyId,context:{applicationId,objectId,ownerId:row.ownerId}});
      if(plain.length!==row.sizeBytes||sniffImage(plain)!==row.mimeType)return result('content_invalid');
      return result(row.status==='deleting'||row.rotationTargetKeyId!=null?'pending':'verified',true,envelope.keyId===keyId);
    }catch{return result('authentication_failed');}
    finally{if(Buffer.isBuffer(key))key.fill(0);if(Buffer.isBuffer(plain))plain.fill(0);}
  };
}
