import {randomUUID} from 'node:crypto';
import {encryptBytes,decryptBytes} from '@nikitiniu5-21/security-core';
const FORMATS=new Set(['image/jpeg','image/png','image/webp']);
const validId=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[^\x21-\x7e]/.test(v);
function sniffImage(bytes){
  if(!Buffer.isBuffer(bytes)||bytes.length<12)throw new TypeError('Unsupported image content');
  if(bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff)return 'image/jpeg';
  if(bytes.subarray(0,8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a])))return 'image/png';
  if(bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP')return 'image/webp';
  throw new TypeError('Unsupported image content');
}
function validateProcessed(result,{maxOutputBytes,maxDimension,maxPixels}){
  if(!result||!Buffer.isBuffer(result.bytes)||result.bytes.length<12||result.bytes.length>maxOutputBytes||
    !FORMATS.has(result.mimeType)||sniffImage(result.bytes)!==result.mimeType||
    result.reencoded!==true||result.metadataRemoved!==true||
    !Number.isSafeInteger(result.width)||result.width<1||result.width>maxDimension||
    !Number.isSafeInteger(result.height)||result.height<1||result.height>maxDimension||
    result.width*result.height>maxPixels)throw new TypeError('Image processor returned an unsafe result');
  return {bytes:Buffer.from(result.bytes),mimeType:result.mimeType,width:result.width,height:result.height};
}
export function createMediaService({applicationId,objectStore,metadataStore,keyProvider,processImage,authorize,quotaService,maintenanceBarrier,
  maxInputBytes=10*1024*1024,maxOutputBytes=10*1024*1024,maxDimension=12000,maxPixels=40000000,
  now=()=>Math.floor(Date.now()/1000)}={}){
  if(!validId(applicationId)||!objectStore||!['put','get','delete'].every(k=>typeof objectStore[k]==='function')||
    !metadataStore||!['insert','find','markDeleting','delete'].every(k=>typeof metadataStore[k]==='function')||
    !keyProvider||typeof keyProvider.getActiveKey!=='function'||typeof keyProvider.getKey!=='function'||
    typeof processImage!=='function'||typeof authorize!=='function'||typeof now!=='function'||
    (maintenanceBarrier!==undefined&&typeof maintenanceBarrier?.withMutation!=='function')||
    (quotaService!==undefined&&(!quotaService||quotaService.applicationId!==applicationId||!['reserve','commit','release','usage'].every(k=>typeof quotaService[k]==='function')))||
    !Number.isInteger(maxInputBytes)||maxInputBytes<12||maxInputBytes>10*1024*1024||
    !Number.isInteger(maxOutputBytes)||maxOutputBytes<12||maxOutputBytes>10*1024*1024||
    !Number.isInteger(maxDimension)||maxDimension<1||maxDimension>20000||
    !Number.isSafeInteger(maxPixels)||maxPixels<1||maxPixels>100000000)
    throw new TypeError('Invalid media service configuration');
  function context(ownerId,objectId){return {applicationId,ownerId,objectId};}
  function clock(){const t=now();if(!Number.isSafeInteger(t)||t<0||t>Number.MAX_SAFE_INTEGER)throw new TypeError('Invalid timestamp');return t;}
  async function findAuthorized(actorId,objectId,action){
    if(!validId(actorId)||!validId(objectId))return null;
    const record=await metadataStore.find(applicationId,objectId);
    if(!record||record.applicationId!==applicationId||record.objectId!==objectId||!validId(record.ownerId)||
      !['active','deleting'].includes(record.status))return null;
    if(await authorize({actorId,ownerId:record.ownerId,action,object:{...record}})!==true)return null;
    return record;
  }
  async function upload({actorId,ownerId,bytes}={}) {
    if(!validId(actorId)||!validId(ownerId)||!Buffer.isBuffer(bytes)||bytes.length<12||bytes.length>maxInputBytes)
      throw new TypeError('Invalid media upload');
    if(await authorize({actorId,ownerId,action:'upload',object:null})!==true)throw new Error('Media access denied');
    const sourceMimeType=sniffImage(bytes);
    const processed=validateProcessed(await processImage({bytes:Buffer.from(bytes),sourceMimeType,maxOutputBytes,maxDimension,maxPixels,stripMetadata:true}),
      {maxOutputBytes,maxDimension,maxPixels});
    const objectId=randomUUID(),createdAt=clock(),sizeBytes=processed.bytes.length;
    let reserved=false,stored=false,storeAttempted=false,active;
    try {
      if(quotaService) {
        await quotaService.reserve({ownerId,objectId,estimatedBytes:sizeBytes});
        reserved=true;
      }
      active=keyProvider.getActiveKey();
      if(!active||!validId(active.keyId)||!Buffer.isBuffer(active.key)||active.key.length!==32)
        throw new Error('Active media key unavailable');
      let envelope;
      try { envelope=encryptBytes(processed.bytes,{key:active.key,keyId:active.keyId,context:context(ownerId,objectId)}); }
      finally { active.key.fill(0);active=null; }
      storeAttempted=true;
      const putResult=await objectStore.put({applicationId,objectId,envelope});
      storeAttempted=false;
      if(putResult!==true)throw new Error('Private media object was not stored');
      stored=true;
      if(quotaService)await quotaService.commit({ownerId,objectId,actualBytes:sizeBytes});
      const metadata={applicationId,objectId,ownerId,mimeType:processed.mimeType,sizeBytes,
        width:processed.width,height:processed.height,keyId:envelope.keyId,createdAt,status:'active'};
      if(await metadataStore.insert(metadata)!==true)throw new Error('Media metadata was not stored');
      return {...metadata};
    } catch(error) {
      let safeToRelease=!storeAttempted;
      if(stored) {
        try {
          if(await objectStore.delete({applicationId,objectId})===true) {
            stored=false;
            safeToRelease=true;
          } else safeToRelease=false;
        } catch { safeToRelease=false; }
      }
      if(quotaService&&reserved&&safeToRelease) {
        try { await quotaService.release({ownerId,objectId});reserved=false; }
        catch { /* A stale reservation is safer than an undercount; reconciliation can release it. */ }
      }
      throw error;
    } finally {
      if(active?.key?.fill)active.key.fill(0);
      processed.bytes.fill(0);
    }
  }
  async function get({actorId,objectId}={}){
    let metadata=await findAuthorized(actorId,objectId,'read');
    if(!metadata||metadata.status!=='active')return null;
    const envelope=await objectStore.get({applicationId,objectId});
    if(!envelope)throw new Error('Private media object is missing');
    if(envelope.keyId!==metadata.keyId&&envelope.keyId!==metadata.rotationTargetKeyId){
      const fresh=await findAuthorized(actorId,objectId,'read');
      if(!fresh||fresh.status!=='active'||fresh.ownerId!==metadata.ownerId)return null;
      metadata=fresh;
    }
    if((envelope.keyId!==metadata.keyId&&envelope.keyId!==metadata.rotationTargetKeyId)||!FORMATS.has(metadata.mimeType)||!Number.isSafeInteger(metadata.sizeBytes)||metadata.sizeBytes<1||
      !Number.isSafeInteger(metadata.width)||metadata.width<1||metadata.width>maxDimension||!Number.isSafeInteger(metadata.height)||metadata.height<1||metadata.height>maxDimension||metadata.width*metadata.height>maxPixels)
      throw new Error('Stored media metadata is invalid');
    const key=keyProvider.getKey(envelope.keyId);
    let bytes;
    try{bytes=decryptBytes(envelope,{key,keyId:envelope.keyId,context:context(metadata.ownerId,objectId)});}
    finally{key.fill(0);}
    if(bytes.length!==metadata.sizeBytes||bytes.length>maxOutputBytes||sniffImage(bytes)!==metadata.mimeType){bytes.fill(0);throw new Error('Stored media integrity check failed');}
    return {objectId,mimeType:metadata.mimeType,width:metadata.width,height:metadata.height,bytes};
  }
  async function remove({actorId,objectId}={}){
    const metadata=await findAuthorized(actorId,objectId,'delete');
    if(!metadata)return false;
    if(await metadataStore.markDeleting({applicationId,objectId,ownerId:metadata.ownerId})!==true)return false;
    if(await objectStore.delete({applicationId,objectId})!==true)throw new Error('Private media deletion is pending');
    if(quotaService)await quotaService.release({ownerId:metadata.ownerId,objectId});
    if(await metadataStore.delete({applicationId,objectId,ownerId:metadata.ownerId})!==true)throw new Error('Media metadata deletion is pending');
    return true;
  }
  const mutate=work=>maintenanceBarrier?maintenanceBarrier.withMutation(applicationId,work):work();
  return Object.freeze({upload:request=>mutate(()=>upload(request)),get,delete:request=>mutate(()=>remove(request))});
}
export function sealMedia(bytes,options){if(!Buffer.isBuffer(bytes)||bytes.length===0)throw new TypeError('Empty or invalid media');return encryptBytes(bytes,options);}
export function openMedia(envelope,options){return decryptBytes(envelope,options);}
export {sniffImage};
