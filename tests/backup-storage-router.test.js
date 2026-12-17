import test from 'node:test';
import assert from 'node:assert/strict';
import {createBackupStorageRouter,MAX_BACKUP_CHUNK_BYTES} from '../packages/backup-core/index.js';
function memory(){
  const objects=new Map();
  const key=c=>JSON.stringify([c.applicationId,c.environment,c.backupId,c.objectId]);
  return {objects,async put(c){const k=key(c);if(objects.has(k)){if(!objects.get(k).equals(c.bytes))throw Error('conflict');return 'exists';}objects.set(k,Buffer.from(c.bytes));return 'stored';},async get(c){const bytes=objects.get(key(c));if(!bytes||bytes.length>c.maxBytes)throw Error('missing');return Buffer.from(bytes);}};
}
test('independent configured destinations, verified retry and scope isolation',async()=>{
  const local=memory(),remote=memory();let offline=true;
  const router=createBackupStorageRouter({targets:{local,remote:{put:c=>{if(offline)throw Error('private host failure');return remote.put(c);},get:c=>remote.get(c)}},authorize:()=>true});
  const c={applicationId:'app',environment:'test',backupId:'a'.repeat(64),bytes:Buffer.from('opaque test bytes'),targets:['remote','local']};
  const first=await router.publish(c);
  assert.deepEqual(first.results,[{target:'remote',status:'unavailable'},{target:'local',status:'verified'}]);assert.equal(first.allVerified,false);
  assert.ok(!JSON.stringify(first).includes('private host'));
  offline=false;const second=await router.publish(c);assert.equal(second.allVerified,true);assert.equal(second.objectId,first.objectId);assert.equal(local.objects.size,1);
  const ref={...c,objectId:first.objectId,size:first.size,target:'remote'};
  assert.deepEqual(await router.fetch(ref),c.bytes);
  await assert.rejects(router.fetch({...ref,applicationId:'other'}),/unavailable/);
  remote.objects.values().next().value[0]^=1;
  await assert.rejects(router.fetch(ref),/unavailable/);
  await assert.rejects(router.publish({...c,targets:['local','local']}),/targets/);
  await assert.rejects(router.publish({...c,bytes:Buffer.alloc(MAX_BACKUP_CHUNK_BYTES+1)}),/chunk/);
});
test('authorization and readback verification fail independently',async()=>{
  const good=memory(),denied=memory();
  const router=createBackupStorageRouter({targets:{denied,broken:{put:()=> 'stored',get:()=>Buffer.from('bad')},good},authorize:s=>s.target!=='denied'});
  const c={applicationId:'app',environment:'test',backupId:'b'.repeat(64),bytes:Buffer.from('abc'),targets:['denied','broken','good']};
  const r=await router.publish(c);assert.deepEqual(r.results.map(x=>x.status),['denied','unverified','verified']);assert.equal(denied.objects.size,0);
  await assert.rejects(router.fetch({...c,objectId:r.objectId,size:r.size,target:'denied'}),/denied/);
});
