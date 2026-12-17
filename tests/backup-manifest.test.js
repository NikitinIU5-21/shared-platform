import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createBackupChunkCodec} from '../packages/backup-core/encrypted-chunks.js';
import {createBackupManifestCodec,MANIFEST_STREAM_ID} from '../packages/backup-core/manifest.js';
import {createKeyProvider} from '../packages/security-core/key-provider.js';
const chunkCodec=createBackupChunkCodec({keyProvider:createKeyProvider({activeKeyId:'backup',resolveKey:()=>Buffer.alloc(32,5)})});
const codec=createBackupManifestCodec({chunkCodec});
const c={applicationId:'app',environment:'test',backupId:'a'.repeat(64)};
const streamId='b'.repeat(64);
const hash=v=>createHash('sha256').update(v).digest('hex');
function chunk(index,plain){
  const bytes=chunkCodec.encrypt({...c,streamId,index,bytes:Buffer.from(plain)});
  return {bytes,ref:{objectId:hash(bytes),size:bytes.length,plainSize:Buffer.byteLength(plain),keyId:'backup'}};
}
test('authenticated ordered manifest and actual data chunks',()=>{
  const parts=[chunk(0,'first'),chunk(1,'second')];
  const streams=[{streamId,kind:'files',chunks:parts.map(p=>p.ref)},{streamId:'c'.repeat(64),kind:'configuration',chunks:[]}];
  const sealed=codec.seal({...c,streams});
  const m=codec.open({...c,bytes:sealed.bytes,reference:sealed.reference});
  assert.deepEqual(m,sealed.manifest);assert.equal(m.totalBytes,11);assert.equal(m.chunkCount,2);
  assert.deepEqual(m.streams[0].chunks,parts.map(p=>p.ref));
  for(let i=0;i<2;i++){
    const ref=m.streams[0].chunks[i];
    assert.equal(hash(parts[i].bytes),ref.objectId);
    assert.equal(chunkCodec.decrypt({...c,streamId,index:i,bytes:parts[i].bytes,expectedKeyId:ref.keyId}).toString(),i===0?'first':'second');
  }
  assert.throws(()=>chunkCodec.decrypt({...c,streamId,index:1,bytes:parts[0].bytes}),/authentication/);
  assert.throws(()=>codec.open({...c,environment:'other',bytes:sealed.bytes,reference:sealed.reference}),/authentication/);
  assert.throws(()=>codec.open({...c,bytes:sealed.bytes,reference:{...sealed.reference,objectId:'f'.repeat(64)}}),/manifest/);
  const tampered=Buffer.from(sealed.bytes);tampered[tampered.length-1]^=1;
  assert.throws(()=>codec.open({...c,bytes:tampered,reference:{...sealed.reference,objectId:hash(tampered)}}),/authentication/);
  const other=codec.seal({...c,streams});
  assert.throws(()=>codec.open({...c,bytes:other.bytes,reference:sealed.reference}),/manifest/);
});
test('reject inconsistent references and reserved or duplicate streams',()=>{
  const {ref}=chunk(0,'x');
  const stream={streamId,kind:'files',chunks:[ref]};
  for(const streams of [[],[stream,stream],[{...stream,streamId:MANIFEST_STREAM_ID}],[{...stream,chunks:[ref,ref]}],[{...stream,chunks:[{...ref,size:ref.size+1}]}],[{...stream,kind:'../config'}],[{...stream,chunks:Array(8193).fill(ref)}]]){
    assert.throws(()=>codec.seal({...c,streams}),/manifest/);
  }
  const bytes=chunkCodec.encrypt({...c,streamId:MANIFEST_STREAM_ID,index:0,bytes:Buffer.from('[1,[]]')});
  assert.throws(()=>codec.open({...c,bytes,reference:{objectId:hash(bytes),size:bytes.length,keyId:'backup'}}),/manifest/);
});
