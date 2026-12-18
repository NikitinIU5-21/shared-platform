import {createHash} from 'node:crypto';
import {MAX_BACKUP_CHUNK_BYTES} from './index.js';
import {createPostgresBackupCatalog} from './postgres-catalog.js';

const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=(v,max)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
const hash=v=>createHash('sha256').update(v).digest('hex');
const check=v=>{if(!v)throw Error('Invalid completion checkpoint state');};
const same=(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i]);
function targets(v){
  check(Array.isArray(v)&&v.length>=1&&v.length<=32&&new Set(v).size===v.length&&v.every(t=>typeof t==='string'&&/^[a-z][a-z0-9_-]{0,63}$/.test(t)));
  return [...v];
}
const where='application_id=$1 AND environment=$2 AND backup_id=$3';

// Positive readbacks accumulate only for immutable, fixed target bindings.
// A bounded tick persists a contiguous verified prefix; replay after a crash
// is safe. Every checkpoint update and catalog finalization locks/fences the
// active delivery job in a short SQL transaction (no remote I/O in it).
export function createPostgresCheckpointedBackupCoordinator({pool,router,manifestCodec,chunkCodec,authorize,profileId,batchSize=8}={}){
  check(typeof pool?.connect==='function'&&typeof pool?.query==='function'&&typeof router?.fetch==='function'&&typeof router?.publish==='function'&&typeof manifestCodec?.open==='function'&&typeof chunkCodec?.decrypt==='function'&&typeof authorize==='function'&&hex(profileId)&&Number.isInteger(batchSize)&&batchSize>=1&&batchSize<=64);
  const catalog=createPostgresBackupCatalog({pool,manifestCodec,authorize});
  return async function complete(v={}){
    const c={applicationId:v.applicationId,environment:v.environment,backupId:v.backupId},actor=v.actor,leaseToken=v.leaseToken;
    check(id(c.applicationId,256)&&id(c.environment,128)&&hex(c.backupId)&&hex(leaseToken));
    const args=[c.applicationId,c.environment,c.backupId];
    const gate=async(target,action='backup_snapshot_complete')=>{
      if(await authorize({...c,actor,action,...(target===undefined?{}:{target})})!==true)throw Error('Backup checkpoint completion denied');
    };
    const status=(state,extra={})=>({status:state,...extra,restoreVerified:false});
    await gate();
    const saved=await catalog.read({...c,actor});await gate();
    if(!saved||saved.state==='reserved')return status('not-ready');
    check(['pinned','recorded'].includes(saved.state));
    const all=targets(saved.targets),pin=saved.pin,eligible=targets(pin?.eligibleTargets);
    check(eligible.length===all.length&&all.every(t=>eligible.includes(t)));
    const ref=pin.reference,bytes=pin.bytes;
    check(hex(ref?.objectId)&&id(ref.keyId,128)&&Number.isInteger(ref.size)&&ref.size>=35&&ref.size<=MAX_BACKUP_CHUNK_BYTES&&Buffer.isBuffer(bytes)&&bytes.length===ref.size&&hash(bytes)===ref.objectId);
    const manifest=manifestCodec.open({...c,reference:ref,bytes});
    check(manifest.chunkCount===pin.chunkCount&&manifest.totalBytes===pin.totalBytes);
    const chunks=manifest.streams.flatMap(s=>s.chunks.map((chunk,index)=>({streamId:s.streamId,index,chunk})));
    const count=chunks.length;check(count===manifest.chunkCount);
    const leaseSql='SELECT 1 FROM shared_backup_delivery_jobs WHERE '+where+" AND manifest_id=$4 AND state='leased' AND lease_token=$5 AND lease_until>clock_timestamp()";
    const leaseArgs=[...args,ref.objectId,leaseToken];
    async function active(){
      await gate();
      return (await pool.query(leaseSql,leaseArgs)).rowCount===1;
    }
    const parse=r=>{
      check(r?.manifest_id===ref.objectId&&r.profile_id===profileId&&same(targets(r.targets),all)&&r.chunk_count===count&&Number.isInteger(r.target_index)&&r.target_index>=0&&r.target_index<=all.length&&Number.isInteger(r.next_chunk)&&r.next_chunk>=0&&r.next_chunk<=count&&(r.target_index<all.length||r.next_chunk===0));
      return {targetIndex:r.target_index,nextChunk:r.next_chunk};
    };
    async function row(db){return (await db.query('SELECT manifest_id,profile_id,targets,chunk_count,target_index,next_chunk FROM shared_backup_completion_checkpoints WHERE '+where,args)).rows[0];}
    // Locks the actual job lease so a reclaimer cannot interleave with a CAS
    // or final catalog result. Release promptly before doing remote operations.
    async function transaction(fn){
      await gate(undefined,'backup_snapshot_checkpoint');
      const db=await pool.connect();let begun=false,discard=true;
      try{
        await db.query('BEGIN');begun=true;
        if((await db.query(leaseSql+' FOR UPDATE',leaseArgs)).rowCount!==1){await db.query('ROLLBACK');begun=false;discard=false;return null;}
        const result=await fn(db);
        await gate(undefined,'backup_snapshot_checkpoint');
        if((await db.query(leaseSql,leaseArgs)).rowCount!==1){await db.query('ROLLBACK');begun=false;discard=false;return null;}
        await db.query('COMMIT');begun=false;discard=false;return result;
      }finally{try{if(begun){await db.query('ROLLBACK');discard=false;}}finally{db.release(discard);}}
    }
    if(saved.state==='recorded'){
      if(!await active())return status('lease-lost');
      return status('recorded',{result:structuredClone(saved.result),freshVerification:false});
    }
    const initial=await transaction(async db=>{
      let r=await row(db);
      if(!r){
        await db.query('INSERT INTO shared_backup_completion_checkpoints(application_id,environment,backup_id,manifest_id,profile_id,targets,chunk_count) VALUES($1,$2,$3,$4,$5,$6,$7)',[...args,ref.objectId,profileId,all,count]);
        r=await row(db);
      }
      return parse(r);
    });
    if(!initial)return status('lease-lost');
    let position={...initial},verifiedOperations=0,failed=false;
    for(let i=0;i<batchSize&&position.targetIndex<all.length;i++){
      const target=all[position.targetIndex];
      if(!await active())return status('lease-lost');
      await gate(target);
      if(position.nextChunk<count){
        const {streamId,index,chunk}=chunks[position.nextChunk];let plain;
        try{
          const data=await router.fetch({...c,actor,target,objectId:chunk.objectId,size:chunk.size});
          check(Buffer.isBuffer(data)&&data.length===chunk.size&&hash(data)===chunk.objectId);
          plain=chunkCodec.decrypt({...c,streamId,index,expectedKeyId:chunk.keyId,bytes:data});
          check(Buffer.isBuffer(plain)&&plain.length===chunk.plainSize);
        }catch{failed=true;}
        finally{if(Buffer.isBuffer(plain))plain.fill(0);}
        if(!failed)position.nextChunk++;
      }else{
        // Manifest is the last operation at this target. It is the exact
        // ciphertext pinned at capture, never re-encrypted on retry.
        try{
          const r=await router.publish({...c,actor,targets:[target],bytes:Buffer.from(bytes)});
          check(r?.objectId===ref.objectId&&r.size===ref.size&&r.allVerified===true&&Array.isArray(r.results)&&r.results.length===1&&r.results[0]?.target===target&&r.results[0].status==='verified');
        }catch{failed=true;}
        if(!failed){position.targetIndex++;position.nextChunk=0;}
      }
      await gate(target);
      if(!await active())return status('lease-lost');
      if(failed)break;
      verifiedOperations++;
    }
    // Persist successful operations even if a later operation in this batch
    // failed. CAS prevents duplicate concurrent invocations advancing out of order.
    if(verifiedOperations>0){
      const updated=await transaction(async db=>{
        const current=parse(await row(db));
        if(current.targetIndex!==initial.targetIndex||current.nextChunk!==initial.nextChunk)return false;
        const r=await db.query('UPDATE shared_backup_completion_checkpoints SET target_index=$4,next_chunk=$5,updated_at=clock_timestamp() WHERE '+where+' AND target_index=$6 AND next_chunk=$7',[...args,position.targetIndex,position.nextChunk,initial.targetIndex,initial.nextChunk]);
        return r.rowCount===1;
      });
      if(updated!==true)return status('lease-lost');
    }
    const progress={manifestId:ref.objectId,targetCount:all.length,verifiedTargets:all.slice(0,position.targetIndex),nextChunk:position.nextChunk,chunkCount:count,verifiedOperations};
    if(position.targetIndex<all.length)return status(failed?'pending':'progress',progress);
    // All target manifests were published and read back. Fence the final
    // immutable ledger write with the same lease and exact checkpoint identity.
    const result={reference:{...ref},chunkCount:count,totalBytes:manifest.totalBytes,results:all.map(target=>({target,status:'verified'})),completeTargets:all,allVerified:true};
    const recorded=await transaction(async db=>{
      const current=parse(await row(db));check(current.targetIndex===all.length&&current.nextChunk===0);
      const txCatalog=createPostgresBackupCatalog({pool:db,manifestCodec,authorize});
      const latest=await txCatalog.read({...c,actor});
      check(latest?.pin?.reference?.objectId===ref.objectId&&same(targets(latest.targets),all));
      if(latest.state==='recorded'){check(latest.result?.allVerified===true);return latest.result;}
      check(latest.state==='pinned');
      check(await txCatalog.recordResult({...c,actor,result:structuredClone(result)})===true);
      return result;
    });
    if(!recorded)return status('lease-lost');
    return status('recorded',{result:structuredClone(recorded),freshVerification:false,checkpointedVerification:true});
  };
}
