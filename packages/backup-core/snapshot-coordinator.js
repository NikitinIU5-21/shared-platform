import {createHash} from 'node:crypto';
import {MAX_BACKUP_CHUNK_BYTES} from './index.js';
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=(v,max)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
const hash=v=>createHash('sha256').update(v).digest('hex');
function scope(v){
  if(!id(v?.applicationId,256)||!id(v.environment,128)||!hex(v.backupId))throw Error('Invalid backup snapshot scope');
  return {applicationId:v.applicationId,environment:v.environment,backupId:v.backupId};
}
function targets(v){
  if(!Array.isArray(v)||v.length<1||v.length>32||new Set(v).size!==v.length||v.some(t=>typeof t!=='string'||!/^[a-z][a-z0-9_-]{0,63}$/.test(t)))throw Error('Invalid backup snapshot targets');
  return v.slice();
}
// Historical catalog completion is recorded only when every intended target has verified its entire snapshot.
// A replay is safe with immutable storage: the exact pinned manifest ciphertext is never regenerated.
export function createBackupSnapshotCoordinator({catalog,router,manifestCodec,chunkCodec,authorize}={}){
  if(typeof catalog?.read!=='function'||typeof catalog?.recordResult!=='function'||typeof router?.fetch!=='function'||typeof router?.publish!=='function'||typeof manifestCodec?.open!=='function'||typeof chunkCodec?.decrypt!=='function'||typeof authorize!=='function')throw Error('Invalid backup snapshot coordinator configuration');
  return async function complete(input={}){
    const c=scope(input),actor=input.actor;
    const gate=async(target)=>{if(await authorize({...c,actor,action:'backup_snapshot_complete',...(target===undefined?{}:{target})})!==true)throw Error('Backup snapshot completion denied');};
    await gate();
    const saved=await catalog.read({...c,actor});
    await gate();
    if(!saved||saved.state==='reserved')return {status:'not-ready',restoreVerified:false};
    if(saved.state==='recorded')return {status:'recorded',result:structuredClone(saved.result),freshVerification:false,restoreVerified:false};
    if(saved.state!=='pinned')throw Error('Invalid backup snapshot state');
    const all=targets(saved.targets),pin=saved.pin,eligible=targets(pin?.eligibleTargets);
    // This coordinator is for snapshots pinned for ALL intended targets, not legacy partial captures.
    if(eligible.length!==all.length||!all.every(t=>eligible.includes(t)))throw Error('Backup snapshot does not contain every target');
    const reference=pin.reference,bytes=pin.bytes;
    if(!hex(reference?.objectId)||!id(reference.keyId,128)||!Number.isInteger(reference.size)||reference.size<35||reference.size>MAX_BACKUP_CHUNK_BYTES||!Buffer.isBuffer(bytes)||bytes.length!==reference.size||hash(bytes)!==reference.objectId)throw Error('Invalid pinned manifest');
    const manifest=manifestCodec.open({...c,reference,bytes});
    if(manifest.chunkCount!==pin.chunkCount||manifest.totalBytes!==pin.totalBytes)throw Error('Invalid pinned manifest counts');
    const results=[];
    for(const target of all){
      await gate(target);
      let verified=true;
      for(const stream of manifest.streams){
        for(const [index,chunk] of stream.chunks.entries()){
          await gate(target);
          let plain;
          try{
            const data=await router.fetch({...c,actor,target,objectId:chunk.objectId,size:chunk.size});
            if(!Buffer.isBuffer(data)||data.length!==chunk.size||hash(data)!==chunk.objectId)throw Error('Backup chunk unavailable');
            plain=chunkCodec.decrypt({...c,streamId:stream.streamId,index,expectedKeyId:chunk.keyId,bytes:data});
            if(!Buffer.isBuffer(plain)||plain.length!==chunk.plainSize)throw Error('Backup chunk invalid');
          }catch{verified=false;}
          finally{if(Buffer.isBuffer(plain))plain.fill(0);}
          if(!verified)break;
        }
        if(!verified)break;
      }
      if(!verified){results.push({target,status:'unverified'});continue;}
      // The completion object is written only after all referenced data is readable and authenticated.
      await gate(target);
      let status='unavailable';
      try{
        const r=await router.publish({...c,actor,targets:[target],bytes:Buffer.from(bytes)});
        if(r?.objectId===reference.objectId&&r.size===reference.size&&Array.isArray(r.results)&&r.results.length===1&&r.results[0]?.target===target&&['verified','denied','unverified','unavailable'].includes(r.results[0].status)){
          status=r.results[0].status;
          if(status==='verified'&&r.allVerified!==true)status='unverified';
        }
      }catch{}
      await gate(target);
      results.push({target,status});
    }
    const completeTargets=results.filter(r=>r.status==='verified').map(r=>r.target);
    const result={reference:{...reference},chunkCount:manifest.chunkCount,totalBytes:manifest.totalBytes,results,completeTargets,allVerified:completeTargets.length===all.length};
    await gate();
    if(!result.allVerified)return {status:'pending',result,restoreVerified:false};
    // Catalog supports one immutable final result. Do not record partial results that would prevent a retry.
    if(await catalog.recordResult({...c,actor,result:structuredClone(result)})===true)return {status:'recorded',result,freshVerification:true,restoreVerified:false};
    const latest=await catalog.read({...c,actor});await gate();
    if(latest?.state==='recorded'&&latest.result?.allVerified===true&&latest.result.reference.objectId===reference.objectId)return {status:'recorded',result:structuredClone(latest.result),freshVerification:false,restoreVerified:false};
    throw Error('Backup completion persistence failed');
  };
}
