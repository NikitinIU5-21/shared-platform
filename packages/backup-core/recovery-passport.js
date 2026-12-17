import {MAX_BACKUP_CHUNK_BYTES} from './index.js';
const STREAM='f'.repeat(64),MAX_BYTES=16384;
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=(v,max)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
const invalid=()=>{throw Error('Invalid recovery passport');};
function scope(v){
  if(!id(v?.applicationId,256)||!id(v.environment,128)||!hex(v.backupId))invalid();
  return {applicationId:v.applicationId,environment:v.environment,backupId:v.backupId,streamId:STREAM,index:0};
}
function targets(v){
  if(!Array.isArray(v)||v.length<1||v.length>32)invalid();
  const out=[];for(const t of v){if(typeof t!=='string'||!/^[a-z][a-z0-9_-]{0,63}$/.test(t)||out.includes(t))invalid();out.push(t);}return out;
}
function ref(v){
  if(!hex(v?.objectId)||!id(v.keyId,128)||!Number.isInteger(v.size)||v.size<35||v.size>MAX_BACKUP_CHUNK_BYTES)invalid();
  return {objectId:v.objectId,size:v.size,keyId:v.keyId};
}
function normalized(reference,completeTargets,chunkCount,totalBytes){
  if(!Number.isInteger(chunkCount)||chunkCount<0||chunkCount>8192||!Number.isSafeInteger(totalBytes)||totalBytes<chunkCount||totalBytes>chunkCount*4194143)invalid();
  return {reference:ref(reference),completeTargets:targets(completeTargets),chunkCount,totalBytes};
}
function wire(p){return ['shared-platform-recovery-passport',1,[p.reference.objectId,p.reference.size,p.reference.keyId],p.completeTargets,p.chunkCount,p.totalBytes];}
// recoveryCodec MUST use independent recovery-purpose keys, not backup data keys.
// The host supplies a trusted recorded catalog entry, never a public client payload.
export function createBackupRecoveryPassport({recoveryCodec,manifestCodec,authorize}={}){
  if(typeof recoveryCodec?.encrypt!=='function'||typeof recoveryCodec?.decrypt!=='function'||typeof manifestCodec?.open!=='function'||typeof authorize!=='function')invalid();
  async function gate(c,actor,action){if(await authorize({applicationId:c.applicationId,environment:c.environment,backupId:c.backupId,actor,action})!==true)throw Error('Recovery passport denied');}
  return Object.freeze({
    async seal(v={}){
      const c=scope(v);await gate(c,v.actor,'backup_passport_seal');
      const record=v.record,p=record?.pin,r=record?.result;
      if(record?.state!=='recorded'||!p||!r||!Buffer.isBuffer(p.bytes))invalid();
      const reference=ref(p.reference),other=ref(r.reference);
      if(reference.objectId!==other.objectId||reference.size!==other.size||reference.keyId!==other.keyId)invalid();
      const m=manifestCodec.open({...c,reference,bytes:p.bytes});
      const all=targets(record.targets),eligible=targets(p.eligibleTargets);
      const data=normalized(reference,r.completeTargets,m.chunkCount,m.totalBytes);
      if(r.chunkCount!==m.chunkCount||r.totalBytes!==m.totalBytes||!eligible.every(t=>all.includes(t))||!data.completeTargets.every(t=>eligible.includes(t))||!Array.isArray(r.results)||r.results.length!==all.length)invalid();
      const complete=[];
      for(const [i,t] of all.entries()){const row=r.results[i];if(row?.target!==t||!['verified','denied','unverified','unavailable'].includes(row.status))invalid();if(row.status==='verified')complete.push(t);}
      if(complete.length!==data.completeTargets.length||!complete.every(t=>data.completeTargets.includes(t))||r.allVerified!==(complete.length===all.length))invalid();
      await gate(c,v.actor,'backup_passport_seal');
      const plain=Buffer.from(JSON.stringify(wire(data)));
      try{
        const bytes=recoveryCodec.encrypt({...c,bytes:plain});
        if(!Buffer.isBuffer(bytes)||bytes.length>MAX_BYTES)invalid();
        return bytes;
      }finally{plain.fill(0);}
    },
    async open(v={}){
      const c=scope(v);await gate(c,v.actor,'backup_passport_open');
      if(!Buffer.isBuffer(v.bytes)||v.bytes.length<35||v.bytes.length>MAX_BYTES)invalid();
      const plain=recoveryCodec.decrypt({...c,bytes:v.bytes});
      try{
        const w=JSON.parse(plain.toString('utf8'));
        if(!Array.isArray(w)||w.length!==6||w[0]!=='shared-platform-recovery-passport'||w[1]!==1||!Array.isArray(w[2])||w[2].length!==3)invalid();
        const p=normalized({objectId:w[2][0],size:w[2][1],keyId:w[2][2]},w[3],w[4],w[5]);
        if(!Buffer.from(JSON.stringify(wire(p))).equals(plain))invalid();
        await gate(c,v.actor,'backup_passport_open');
        return {...p,coverage:'historical-delivery',restoreVerified:false};
      }finally{plain.fill(0);}
    }
  });
}
