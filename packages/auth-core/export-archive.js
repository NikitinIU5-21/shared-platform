import {randomBytes,createHash} from 'node:crypto';
import {encryptBytes,decryptBytes} from '@nikitiniu5-21/security-core';
const id=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[^\x21-\x7e]/.test(v);
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const slug=v=>typeof v==='string'&&/^[a-z0-9][a-z0-9_-]{0,31}$/.test(v);
const path=v=>typeof v==='string'&&v.length<=100&&v.split('/').every(p=>/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(p)&&p!=='.'&&p!=='..');
const oid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
const padded=n=>Math.ceil(n/512)*512;
export function jsonExportEntry(name,value){return {name,bytes:Buffer.from(JSON.stringify(value),'utf8')};}
function tarEntry(name,bytes){
  const h=Buffer.alloc(512),put=(v,o)=>h.write(v,o,'ascii'),oct=(v,n)=>v.toString(8).padStart(n-1,'0')+'\0';
  put(name,0);put(oct(384,8),100);put(oct(0,8),108);put(oct(0,8),116);put(oct(bytes.length,12),124);put(oct(0,12),136);
  h.fill(32,148,156);put('0',156);put('ustar\0',257);put('00',263);
  put(h.reduce((a,b)=>a+b,0).toString(8).padStart(6,'0')+'\0 ',148);
  return [h,bytes,Buffer.alloc(padded(bytes.length)-bytes.length)];
}
export function createOwnedMediaExport({store,mediaService}){
  if(typeof store?.listOwnedMedia!=='function'||typeof mediaService?.get!=='function')throw new TypeError('Invalid media export configuration');
  return async ({applicationId,subjectId,remainingBytes,remainingEntries})=>{
    const rows=await store.listOwnedMedia({applicationId,subjectId,limit:remainingEntries+1});
    if(!Array.isArray(rows)||rows.length>remainingEntries)throw new Error('Export entry limit exceeded');
    const entries=[];let total=0;
    for(const row of rows){
      const ext={'image/jpeg':'jpg','image/png':'png','image/webp':'webp'}[row.mimeType];
      if(!oid(row.objectId)||!ext||!Number.isSafeInteger(row.sizeBytes)||row.sizeBytes<1)throw new Error('Invalid media metadata');
      total+=512+padded(row.sizeBytes);if(total>remainingBytes)throw new Error('Export size limit exceeded');
    }
    for(const row of rows){
      const media=await mediaService.get({actorId:subjectId,objectId:row.objectId});
      if(!media||media.objectId!==row.objectId||media.mimeType!==row.mimeType||!Buffer.isBuffer(media.bytes)||media.bytes.length!==row.sizeBytes)throw new Error('Media export unavailable');
      entries.push({name:row.objectId+'.'+{'image/jpeg':'jpg','image/png':'png','image/webp':'webp'}[row.mimeType],bytes:media.bytes});
    }
    return entries;
  };
}
export function createExportArchive({applicationId,store,keyProvider,authorize,providers,maxBytes=8*1024*1024,maxEntries=100,ttlSeconds=3600}){
  if(!id(applicationId)||!store||!['create','read','prune'].every(k=>typeof store[k]==='function')||typeof keyProvider?.getActiveKey!=='function'||typeof keyProvider?.getKey!=='function'||typeof authorize!=='function'||!providers||typeof providers!=='object'||Array.isArray(providers)||!Number.isInteger(maxBytes)||maxBytes<4096||maxBytes>8*1024*1024||!Number.isInteger(maxEntries)||maxEntries<1||maxEntries>100||!Number.isInteger(ttlSeconds)||ttlSeconds<60||ttlSeconds>86400)throw new TypeError('Invalid export archive configuration');
  const sources=Object.entries(providers);if(!sources.length||sources.length>20||sources.some(([k,v])=>!slug(k)||typeof v!=='function'))throw new TypeError('Invalid export providers');
  async function allowed(action,subjectId,context,archiveId){
    if(action!=='archive_prune'&&!id(subjectId))throw new TypeError('Invalid export subject');
    if(await authorize({applicationId,subjectId,archiveId,action,context})!==true)throw new Error('Export archive forbidden');
  }
  const aad=(subjectId,archiveId)=>({applicationId,ownerId:subjectId,objectId:'export:'+archiveId});
  return {
    async create({subjectId,context}){
      await allowed('archive_create',subjectId,context);
      const entries=[],names=new Set();let size=1024;
      for(const [namespace,provide] of sources){
        const result=await provide({applicationId,subjectId,context,remainingBytes:maxBytes-size,remainingEntries:maxEntries-entries.length});
        if(!Array.isArray(result)||result.length>maxEntries-entries.length)throw new Error('Export entry limit exceeded');
        for(const e of result){
          const name=namespace+'/'+e?.name;
          if(!path(e?.name)||!path(name)||!Buffer.isBuffer(e.bytes)||names.has(name.toLowerCase()))throw new Error('Invalid export entry');
          size+=512+padded(e.bytes.length);if(size>maxBytes)throw new Error('Export size limit exceeded');
          names.add(name.toLowerCase());entries.push({name,bytes:Buffer.from(e.bytes)});
        }
      }
      const manifest=jsonExportEntry('manifest.json',{schemaVersion:1,format:'tar',entries:entries.map(e=>({path:e.name,sizeBytes:e.bytes.length,sha256:createHash('sha256').update(e.bytes).digest('hex')}))});
      size+=512+padded(manifest.bytes.length);if(size>maxBytes)throw new Error('Export size limit exceeded');
      const archiveId=randomBytes(32).toString('hex'),bytes=Buffer.concat([...tarEntry(manifest.name,manifest.bytes),...entries.flatMap(e=>tarEntry(e.name,e.bytes)),Buffer.alloc(1024)],size);
      let envelope;try{
        const active=keyProvider.getActiveKey();try{envelope=encryptBytes(bytes,{key:active.key,keyId:active.keyId,context:aad(subjectId,archiveId)});}finally{active.key.fill(0);}
      }finally{bytes.fill(0);for(const e of entries)e.bytes.fill(0);}
      await allowed('archive_create',subjectId,context);
      return store.create({applicationId,subjectId,archiveId,envelope,sizeBytes:size,ttlSeconds});
    },
    async download({subjectId,archiveId,context}){
      if(!hex(archiveId))throw new TypeError('Invalid archive ID');
      await allowed('archive_download',subjectId,context,archiveId);
      const row=await store.read({applicationId,subjectId,archiveId});if(!row)return null;
      const key=keyProvider.getKey(row.envelope.keyId);let bytes;
      try{bytes=decryptBytes(row.envelope,{key,keyId:row.envelope.keyId,context:aad(subjectId,archiveId)});}finally{key.fill(0);}
      if(bytes.length!==row.sizeBytes||bytes.length>8*1024*1024){bytes.fill(0);throw new Error('Invalid archive size');}
      return {archiveId,filename:'personal-data.tar',mimeType:'application/x-tar',bytes,expiresAt:row.expiresAt};
    },
    async prune({limit=100,context}={}){
      if(!Number.isInteger(limit)||limit<1||limit>1000)throw new TypeError('Invalid archive cleanup limit');
      await allowed('archive_prune',null,context);
      return store.prune({applicationId,limit});
    }
  };
}
