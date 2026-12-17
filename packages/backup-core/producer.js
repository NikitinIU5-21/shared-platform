import {createHash} from 'node:crypto';
import {MAX_BACKUP_PLAINTEXT_BYTES} from './encrypted-chunks.js';
import {MANIFEST_STREAM_ID,MAX_MANIFEST_STREAMS,MAX_MANIFEST_CHUNKS} from './manifest.js';
const kinds=['mysql','postgresql','files','configuration','opaque'];
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=(v,max)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
const targetId=v=>typeof v==='string'&&/^[a-z][a-z0-9_-]{0,63}$/.test(v);
const hash=v=>createHash('sha256').update(v).digest('hex');
function inputs(v){
  if(!id(v?.applicationId,256)||!id(v.environment,128)||!hex(v.backupId)||!Array.isArray(v.targets)||v.targets.length<1||v.targets.length>32||!Array.isArray(v.sources)||v.sources.length<1||v.sources.length>MAX_MANIFEST_STREAMS)throw Error('Invalid backup producer input');
  const targets=[],sources=[],seen=new Set();
  for(const t of v.targets){if(!targetId(t)||targets.includes(t))throw Error('Invalid backup targets');targets.push(t);}
  for(const s of v.sources){
    if(!hex(s?.streamId)||s.streamId===MANIFEST_STREAM_ID||seen.has(s.streamId)||!kinds.includes(s.kind)||typeof s.open!=='function')throw Error('Invalid backup source');
    seen.add(s.streamId);sources.push({streamId:s.streamId,kind:s.kind,open:s.open.bind(s)});
  }
  return {scope:{applicationId:v.applicationId,environment:v.environment,backupId:v.backupId},targets,sources};
}
// One-shot producer. Host reserves a fresh backup ID durably and supplies stable snapshot sources.
export function createBackupProducer({router,chunkCodec,manifestCodec,authorize,reserveId,pinManifest,recordResult}={}){
  if(typeof router?.publish!=='function'||typeof chunkCodec?.encrypt!=='function'||typeof manifestCodec?.seal!=='function'||![authorize,reserveId,pinManifest,recordResult].every(f=>typeof f==='function'))throw Error('Invalid backup producer configuration');
  return async function produce(input={}){
    const {scope,targets,sources}=inputs(input),actor=input.actor;
    const gate=async()=>{if(await authorize({...scope,actor,action:'backup_produce'})!==true)throw Error('Backup production denied');};
    await gate();
    if(await reserveId({...scope,actor,targets:targets.slice()})!==true)throw Error('Backup ID unavailable');
    const states=new Map(targets.map(t=>[t,'pending']));
    const streams=[];let chunkCount=0,totalBytes=0;
    async function publish(bytes,selected){
      if(selected.length===0)throw Error('No verified backup destination remains');
      await gate();
      const objectId=hash(bytes),size=bytes.length;
      const r=await router.publish({...scope,actor,targets:selected.slice(),bytes});
      if(r?.objectId!==objectId||r.size!==size||!Array.isArray(r.results)||r.results.length!==selected.length)throw Error('Invalid backup storage result');
      const seen=new Set();
      for(const row of r.results){
        if(!selected.includes(row?.target)||seen.has(row.target)||!['verified','denied','unverified','unavailable'].includes(row.status))throw Error('Invalid backup storage result');
        seen.add(row.target);
      }
      for(const row of r.results)if(row.status!=='verified')states.set(row.target,row.status);
      return r.results.filter(x=>x.status==='verified').map(x=>x.target);
    }
    const pending=()=>targets.filter(t=>states.get(t)==='pending');
    for(const source of sources){
      await gate();const {streamId,kind}=source,chunks=[];
      const iterable=await source.open({...scope,streamId,actor});
      if(!iterable||typeof iterable[Symbol.asyncIterator]!=='function'&&typeof iterable[Symbol.iterator]!=='function')throw Error('Invalid backup source stream');
      // Bounded source pieces; producer repacks into full-sized chunks.
      const buffer=Buffer.alloc(MAX_BACKUP_PLAINTEXT_BYTES);let used=0;
      async function flush(){
        if(!used)return;
        if(chunkCount>=MAX_MANIFEST_CHUNKS)throw Error('Backup chunk limit exceeded');
        await gate();
        const bytes=chunkCodec.encrypt({...scope,streamId,index:chunks.length,bytes:buffer.subarray(0,used)});
        if(!Buffer.isBuffer(bytes)||bytes.length<35||bytes.subarray(0,4).toString('ascii')!=='SBK1')throw Error('Invalid encrypted chunk');
        const n=bytes[4],keyId=bytes.subarray(5,5+n).toString('latin1');
        if(!id(keyId,128)||keyId.length!==n||bytes.length!==used+33+n)throw Error('Invalid encrypted chunk');
        await publish(bytes,pending());
        if(!pending().length)throw Error('No verified backup destination remains');
        chunks.push({objectId:hash(bytes),size:bytes.length,plainSize:used,keyId});
        chunkCount++;totalBytes+=used;buffer.fill(0,0,used);used=0;
      }
      try{
        for await(const part of iterable){
          if(!Buffer.isBuffer(part)||part.length<1||part.length>MAX_BACKUP_PLAINTEXT_BYTES)throw Error('Invalid backup source piece');
          let offset=0;
          while(offset<part.length){
            const n=Math.min(buffer.length-used,part.length-offset);
            part.copy(buffer,used,offset,offset+n);used+=n;offset+=n;
            if(used===buffer.length)await flush();
          }
        }
        await flush();
      }finally{buffer.fill(0);}
      streams.push({streamId,kind,chunks});
    }
    await gate();
    const sealed=manifestCodec.seal({...scope,streams});
    if(sealed.manifest.chunkCount!==chunkCount||sealed.manifest.totalBytes!==totalBytes||sealed.reference.objectId!==hash(sealed.bytes)||sealed.reference.size!==sealed.bytes.length)throw Error('Invalid sealed manifest');
    // Persist the trusted reference and exact encrypted manifest before making any target complete.
    if(await pinManifest({...scope,actor,reference:{...sealed.reference},bytes:Buffer.from(sealed.bytes),eligibleTargets:pending()})!==true)throw Error('Backup manifest persistence failed');
    const verified=await publish(sealed.bytes,pending());
    for(const target of verified)states.set(target,'verified');
    const result={reference:{...sealed.reference},chunkCount,totalBytes,results:targets.map(target=>({target,status:states.get(target)})),completeTargets:verified.slice(),allVerified:verified.length===targets.length};
    await gate();
    if(await recordResult({...scope,actor,result:structuredClone(result)})!==true)throw Error('Backup result persistence failed');
    return result;
  };
}
