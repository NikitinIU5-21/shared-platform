import test from 'node:test';
import assert from 'node:assert/strict';
import {createBackupProducer} from '../packages/backup-core/producer.js';
import {createBackupStorageRouter} from '../packages/backup-core/index.js';
import {createBackupChunkCodec,MAX_BACKUP_PLAINTEXT_BYTES} from '../packages/backup-core/encrypted-chunks.js';
import {createBackupManifestCodec} from '../packages/backup-core/manifest.js';
import {createKeyProvider} from '../packages/security-core/key-provider.js';
function fixture(){
  const chunkCodec=createBackupChunkCodec({keyProvider:createKeyProvider({activeKeyId:'backup',resolveKey:()=>Buffer.alloc(32,5)})}),manifestCodec=createBackupManifestCodec({chunkCodec});
  const objects=new Map(),failed=new Map(),reserved=new Set(),pins=[],results=[];
  const storage=map=>({put(c){map.set(c.objectId,Buffer.from(c.bytes));return 'stored';},get(c){return map.get(c.objectId);}});
  const bad=storage(failed),router=createBackupStorageRouter({targets:{good:storage(objects),bad:{...bad,put(c){if(failed.size)throw Error('offline');return bad.put(c);}}},authorize:()=>true});
  const options={router,chunkCodec,manifestCodec,authorize:()=>true,reserveId:c=>{if(reserved.has(c.backupId))return false;reserved.add(c.backupId);return true;},pinManifest:c=>{pins.push(c);return true;},recordResult:c=>{results.push(c);return true;}};
  return {options,objects,failed,pins,results,chunkCodec,manifestCodec};
}
const c={applicationId:'app',environment:'test',backupId:'a'.repeat(64),targets:['bad','good']};
test('streams are packed and incomplete target never receives manifest',async()=>{
  const f=fixture(),produce=createBackupProducer(f.options),streamId='b'.repeat(64),plain=Buffer.alloc(MAX_BACKUP_PLAINTEXT_BYTES,7);
  const input={...c,sources:[{streamId,kind:'files',async *open(){yield plain.subarray(0,100);yield plain.subarray(100);yield Buffer.from('end');}},{streamId:'c'.repeat(64),kind:'configuration',*open(){}}]};
  const r=await produce(input);
  assert.deepEqual(r.completeTargets,['good']);assert.equal(r.allVerified,false);assert.equal(r.chunkCount,2);assert.equal(r.totalBytes,plain.length+3);
  assert.equal(f.failed.size,1);assert.equal(f.objects.size,3);assert.equal(f.failed.has(r.reference.objectId),false);
  assert.deepEqual(f.pins[0].eligibleTargets,['good']);assert.deepEqual(f.results[0].result,r);
  const m=f.manifestCodec.open({...c,bytes:f.objects.get(r.reference.objectId),reference:r.reference});
  assert.equal(m.streams[1].chunks.length,0);
  for(const [index,ref] of m.streams[0].chunks.entries()){
    const out=f.chunkCodec.decrypt({...c,streamId,index,expectedKeyId:ref.keyId,bytes:f.objects.get(ref.objectId)});
    assert.deepEqual(out,index===0?plain:Buffer.from('end'));
  }
  await assert.rejects(produce(input),/ID unavailable/);
});
test('failed capture or manifest persistence never publishes completion',async()=>{
  let f=fixture();
  const source={streamId:'b'.repeat(64),kind:'mysql',*open(){yield Buffer.from('part');throw Error('capture failed');}};
  await assert.rejects(createBackupProducer(f.options)({...c,sources:[source]}),/capture failed/);
  assert.equal(f.pins.length,0);assert.equal(f.results.length,0);
  f=fixture();f.options.pinManifest=()=>false;
  await assert.rejects(createBackupProducer(f.options)({...c,sources:[{...source,*open(){yield Buffer.from('ok');}}]}),/persistence/);
  assert.equal(f.objects.size,1);assert.equal(f.results.length,0);
});
