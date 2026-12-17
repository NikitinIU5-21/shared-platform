import {randomBytes,createHash} from 'node:crypto';
import {encryptBytes,decryptBytes} from '@nikitiniu5-21/security-core';
const CHUNK=1048576, MAX=256*CHUNK;
const id=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[^\x21-\x7e]/.test(v);
const hex=v=>typeof v==='string'&&v.length===64&&/^[a-f0-9]{64}$/.test(v);
const path=v=>typeof v==='string'&&v.length<=100&&v.split('/').every(x=>/^[A-Za-z0-9]/.test(x)&&! /[^A-Za-z0-9_.-]/.test(x));
const oid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
function header(name,size){
  const h=Buffer.alloc(512),put=(v,o)=>h.write(v,o,'ascii'),oct=(v,n)=>v.toString(8).padStart(n-1,'0')+'\0';
  put(name,0);put(oct(384,8),100);put(oct(0,8),108);put(oct(0,8),116);put(oct(size,12),124);put(oct(0,12),136);
  h.fill(32,148,156);put('0',156);put('ustar\0',257);put('00',263);put(h.reduce((a,b)=>a+b,0).toString(8).padStart(6,'0')+'\0 ',148);return h;
}
export function createStreamingMediaProvider({store,mediaService}){
  if(typeof store?.listMediaPage!=='function'||typeof mediaService?.get!=='function')throw new TypeError('Invalid media provider');
  return async function*({applicationId,subjectId}){
    let after='';
    for(;;){
      const rows=await store.listMediaPage({applicationId,subjectId,after});
      if(!Array.isArray(rows)||rows.length>50)throw new Error('Invalid media page');
      if(!rows.length)return;
      for(const row of rows){
        const ext={'image/jpeg':'jpg','image/png':'png','image/webp':'webp'}[row.mimeType];
        if(!oid(row.objectId)||row.objectId<=after||!ext||!Number.isInteger(row.sizeBytes)||row.sizeBytes<1||row.sizeBytes>10*CHUNK)throw new Error('Invalid media row');
        const m=await mediaService.get({actorId:subjectId,objectId:row.objectId});
        if(!m||m.objectId!==row.objectId||m.mimeType!==row.mimeType||!Buffer.isBuffer(m.bytes)||m.bytes.length!==row.sizeBytes)throw new Error('Media export unavailable');
        after=row.objectId;yield {name:after+'.'+ext,bytes:m.bytes};
      }
    }
  };
}
export function createStreamExport({applicationId,store,keyProvider,authorize,providers,maxBytes=MAX,maxEntries=1000,ttlSeconds=3600}){
  if(!id(applicationId)||!store||!['begin','append','finish','read','readChunk','prune'].every(k=>typeof store[k]==='function')||typeof keyProvider?.getActiveKey!=='function'||typeof keyProvider?.getKey!=='function'||typeof authorize!=='function'||!Number.isInteger(maxBytes)||maxBytes<4096||maxBytes>MAX||!Number.isInteger(maxEntries)||maxEntries<1||maxEntries>1000||!Number.isInteger(ttlSeconds)||ttlSeconds<60||ttlSeconds>86400)throw new TypeError('Invalid stream export configuration');
  const sources=Object.entries(providers??{});if(!sources.length||sources.length>20||sources.some(([k,v])=>! /^[a-z0-9]/.test(k)||k.length>32||/[^a-z0-9_-]/.test(k)||typeof v!=='function'))throw new TypeError('Invalid export providers');
  async function allow(action,c,context){if(await authorize({...c,action,context})!==true)throw new Error('Stream export forbidden');}
  const aad=(c,suffix)=>({applicationId,ownerId:c.subjectId,objectId:'stream-export:'+c.archiveId+':'+suffix});
  function seal(bytes,c,suffix){const a=keyProvider.getActiveKey();try{return encryptBytes(bytes,{key:a.key,keyId:a.keyId,context:aad(c,suffix)});}finally{a.key.fill(0);}}
  function open(e,c,suffix){const k=keyProvider.getKey(e.keyId);try{return decryptBytes(e,{key:k,keyId:e.keyId,context:aad(c,suffix)});}finally{k.fill(0);}}
  return {
    async create({subjectId,context}){
      if(!id(subjectId))throw new TypeError('Invalid subject');
      const c={applicationId,subjectId,archiveId:randomBytes(32).toString('hex')};await allow('stream_create',c,context);
      if(await store.begin({...c,ttlSeconds})!==true)throw new Error('Stream export unavailable');
      let total=0,index=0,used=0;const buf=Buffer.alloc(CHUNK),digest=createHash('sha256'),entries=[],names=new Set();
      async function flush(){if(!used)return;await allow('stream_create',c,context);const bytes=buf.subarray(0,used);if(await store.append({...c,index,sizeBytes:used,envelope:seal(bytes,c,'chunk:'+index)})!==true)throw new Error('Stream append failed');index++;used=0;}
      async function write(bytes){
        if(total+bytes.length>maxBytes)throw new Error('Stream export size limit exceeded');
        digest.update(bytes);total+=bytes.length;
        for(let off=0;off<bytes.length;){const n=Math.min(CHUNK-used,bytes.length-off);bytes.copy(buf,used,off,off+n);used+=n;off+=n;if(used===CHUNK)await flush();}
      }
      async function entry(name,bytes){await write(header(name,bytes.length));await write(bytes);await write(Buffer.alloc((512-bytes.length%512)%512));}
      try{
        for(const [namespace,provide] of sources){
          for await(const e of await provide({...c,context})){
            const name=namespace+'/'+e?.name;
            if(!path(e?.name)||!path(name)||!Buffer.isBuffer(e.bytes)||e.bytes.length>10*CHUNK||names.has(name.toLowerCase()))throw new Error('Invalid stream export entry');
            if(entries.length>=maxEntries)throw new Error('Stream export entry limit exceeded');
            names.add(name.toLowerCase());entries.push({path:name,sizeBytes:e.bytes.length,sha256:createHash('sha256').update(e.bytes).digest('hex')});
            await entry(name,e.bytes);
          }
        }
        await entry('manifest.json',Buffer.from(JSON.stringify({schemaVersion:1,format:'tar',entries})));await write(Buffer.alloc(1024));await flush();
        const descriptor={schemaVersion:1,chunkCount:index,sizeBytes:total,sha256:digest.digest('hex')};
        await allow('stream_create',c,context);
        return await store.finish({...c,...descriptor,seal:seal(Buffer.from(JSON.stringify(descriptor)),c,'seal')});
      }finally{buf.fill(0);}
    },
    async download({subjectId,archiveId,context}){
      if(!id(subjectId)||!hex(archiveId))throw new TypeError('Invalid archive scope');const c={applicationId,subjectId,archiveId};
      await allow('stream_download',c,context);const row=await store.read(c);if(!row)return null;
      const d=JSON.parse(open(row.seal,c,'seal').toString('utf8'));
      if(d.schemaVersion!==1||!Number.isInteger(d.chunkCount)||d.chunkCount<1||d.chunkCount>256||!Number.isInteger(d.sizeBytes)||d.sizeBytes<1024||d.sizeBytes>MAX||Math.ceil(d.sizeBytes/CHUNK)!==d.chunkCount||!hex(d.sha256)||row.chunkCount!==d.chunkCount||row.sizeBytes!==d.sizeBytes)throw new Error('Invalid stream descriptor');
      async function* body(){
        const hash=createHash('sha256');let total=0;
        for(let index=0;index<d.chunkCount;index++){
          await allow('stream_download',c,context);const part=await store.readChunk({...c,index});
          if(!part)throw new Error('Stream chunk unavailable');
          const bytes=open(part.envelope,c,'chunk:'+index),expected=Math.min(CHUNK,d.sizeBytes-total);
          if(bytes.length!==expected||part.sizeBytes!==expected)throw new Error('Invalid stream chunk size');
          hash.update(bytes);total+=bytes.length;
          if(index===d.chunkCount-1&&(total!==d.sizeBytes||hash.digest('hex')!==d.sha256))throw new Error('Stream integrity check failed');
          yield bytes;
        }
      }
      return {archiveId,filename:'personal-data.tar',mimeType:'application/x-tar',sizeBytes:d.sizeBytes,expiresAt:row.expiresAt,body:body()};
    },
    async prune({limit=5,context}={}){if(!Number.isInteger(limit)||limit<1||limit>10)throw new TypeError('Invalid prune limit');await allow('stream_prune',{applicationId,subjectId:null},context);return store.prune({applicationId,limit});}
  };
}
