import {createHash} from 'node:crypto';
import {MAX_BACKUP_CHUNK_BYTES} from './index.js';
import {MAX_BACKUP_PLAINTEXT_BYTES} from './encrypted-chunks.js';
export const MANIFEST_STREAM_ID='0'.repeat(64);
export const MAX_MANIFEST_STREAMS=128;
export const MAX_MANIFEST_CHUNKS=8192;
const kinds=['mysql','postgresql','files','configuration','opaque'];
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=(v,max)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
const hash=v=>createHash('sha256').update(v).digest('hex');
const invalid=()=>{throw Error('Invalid backup manifest');};
function scope(v){
  if(!id(v?.applicationId,256)||!id(v.environment,128)||!hex(v.backupId))invalid();
  return {applicationId:v.applicationId,environment:v.environment,backupId:v.backupId,streamId:MANIFEST_STREAM_ID,index:0};
}
// Arrays on the wire avoid object-key ordering and duplicate-name ambiguity.
function normalize(streams){
  if(!Array.isArray(streams)||streams.length<1||streams.length>MAX_MANIFEST_STREAMS)invalid();
  const streamIds=new Set(),objects=new Set(),out=[];
  let chunkCount=0,totalBytes=0;
  for(const s of streams){
    if(!hex(s?.streamId)||s.streamId===MANIFEST_STREAM_ID||streamIds.has(s.streamId)||!kinds.includes(s.kind)||!Array.isArray(s.chunks)||s.chunks.length>MAX_MANIFEST_CHUNKS-chunkCount)invalid();
    streamIds.add(s.streamId);
    let streamBytes=0;
    const chunks=[];
    for(const c of s.chunks){
      if(!hex(c?.objectId)||objects.has(c.objectId)||!id(c.keyId,128)||!Number.isInteger(c.plainSize)||c.plainSize<1||c.plainSize>MAX_BACKUP_PLAINTEXT_BYTES||c.size!==c.plainSize+33+c.keyId.length||c.size>MAX_BACKUP_CHUNK_BYTES)invalid();
      objects.add(c.objectId);chunkCount++;streamBytes+=c.plainSize;
      chunks.push({objectId:c.objectId,size:c.size,plainSize:c.plainSize,keyId:c.keyId});
    }
    totalBytes+=streamBytes;
    out.push({streamId:s.streamId,kind:s.kind,chunks,totalBytes:streamBytes});
  }
  return {version:1,streams:out,chunkCount,totalBytes};
}
function wire(m){return [1,m.streams.map(s=>[s.streamId,s.kind,s.chunks.map(c=>[c.objectId,c.size,c.plainSize,c.keyId])])];}
function parse(plain){
  let value;
  try{value=JSON.parse(plain.toString('utf8'));}catch{invalid();}
  if(!Array.isArray(value)||value.length!==2||value[0]!==1||!Array.isArray(value[1]))invalid();
  const m=normalize(value[1].map(s=>{
    if(!Array.isArray(s)||s.length!==3||!Array.isArray(s[2]))invalid();
    return {streamId:s[0],kind:s[1],chunks:s[2].map(c=>{
      if(!Array.isArray(c)||c.length!==4)invalid();
      return {objectId:c[0],size:c[1],plainSize:c[2],keyId:c[3]};
    })};
  }));
  if(!Buffer.from(JSON.stringify(wire(m))).equals(plain))invalid();
  return m;
}
function reference(bytes){
  if(!Buffer.isBuffer(bytes)||bytes.length<35||bytes.length>MAX_BACKUP_CHUNK_BYTES||bytes.subarray(0,4).toString('ascii')!=='SBK1')invalid();
  const n=bytes[4],keyId=bytes.subarray(5,5+n).toString('latin1');
  if(n<1||n>128||!id(keyId,128)||keyId.length!==n||bytes.length<=33+n)invalid();
  return {objectId:hash(bytes),size:bytes.length,keyId};
}
export function createBackupManifestCodec({chunkCodec}={}){
  if(typeof chunkCodec?.encrypt!=='function'||typeof chunkCodec?.decrypt!=='function')throw Error('Invalid manifest codec configuration');
  return Object.freeze({
    seal(input={}){
      const c=scope(input),manifest=normalize(input.streams);
      const plain=Buffer.from(JSON.stringify(wire(manifest)));
      try{
        if(plain.length>MAX_BACKUP_PLAINTEXT_BYTES)invalid();
        const bytes=chunkCodec.encrypt({...c,bytes:plain});
        return {bytes,reference:reference(bytes),manifest};
      }finally{plain.fill(0);}
    },
    open(input={}){
      const c=scope(input),actual=reference(input.bytes),expected=input.reference;
      if(!expected||expected.objectId!==actual.objectId||expected.size!==actual.size||expected.keyId!==actual.keyId)invalid();
      const plain=chunkCodec.decrypt({...c,bytes:input.bytes,expectedKeyId:actual.keyId});
      try{return parse(plain);}finally{plain.fill(0);}
    }
  });
}
