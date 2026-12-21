import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createKeyProvider} from '@nikitiniu5-21/security-core/key-provider';
import {createMediaService,sniffImage} from '@nikitiniu5-21/media-core';
import {createMediaQuotaService,createInMemoryMediaQuotaStore} from '../packages/media-core/quotas.js';

function fixture({processor,quotaService}={}){
  const key=Buffer.alloc(32,0x31),keys=createKeyProvider({activeKeyId:'media-k1',resolveKey:id=>id==='media-k1'?key:null});
  const objects=new Map(),rows=new Map();
  const objectStore={
    async put({applicationId,objectId,envelope}){objects.set(applicationId+':'+objectId,structuredClone(envelope));return true;},
    async get({applicationId,objectId}){return objects.get(applicationId+':'+objectId)??null;},
    async delete({applicationId,objectId}){objects.delete(applicationId+':'+objectId);return true;}
  };
  const metadataStore={
    async insert(record){rows.set(record.applicationId+':'+record.objectId,{...record});return true;},
    async find(app,id){return rows.get(app+':'+id)??null;},
    async markDeleting({applicationId,objectId,ownerId}){const k=applicationId+':'+objectId,row=rows.get(k);if(!row||row.ownerId!==ownerId)return false;row.status='deleting';return true;},
    async delete({applicationId,objectId,ownerId}){const k=applicationId+':'+objectId,row=rows.get(k);if(!row||row.ownerId!==ownerId)return false;rows.delete(k);return true;}
  };
  const input=Buffer.concat([Buffer.from([0xff,0xd8,0xff]),Buffer.alloc(16)]);
  const service=createMediaService({applicationId:'demo-app',objectStore,metadataStore,keyProvider:keys,
    processImage:processor??(async p=>({bytes:Buffer.from(p.bytes),mimeType:'image/jpeg',width:2,height:2,reencoded:true,metadataRemoved:true})),
    authorize:async({actorId,ownerId})=>actorId===ownerId,quotaService,now:()=>1700000000});
  return {service,input,objects,rows};
}
test('media is sniffed, normalized by a mandatory processor, encrypted and stored privately',async()=>{
  const {service,input,objects}=fixture();
  const meta=await service.upload({actorId:'user-1',ownerId:'user-1',bytes:input});
  assert.equal(meta.status,'active');assert.equal(meta.mimeType,'image/jpeg');assert.equal(meta.ownerId,'user-1');
  const envelope=[...objects.values()][0];
  assert.ok(envelope);assert.equal(JSON.stringify(envelope).includes(input.toString('base64')),false);
  assert.equal('url' in meta,false);
  const read=await service.get({actorId:'user-1',objectId:meta.objectId});
  assert.deepEqual(read.bytes,input);
  assert.equal(read.mimeType,'image/jpeg');
});
test('media access is owner-authorized and deletion prevents further reads',async()=>{
  const {service,input,objects,rows}=fixture();
  const meta=await service.upload({actorId:'user-1',ownerId:'user-1',bytes:input});
  assert.equal(await service.get({actorId:'user-2',objectId:meta.objectId}),null);
  assert.equal(await service.delete({actorId:'user-2',objectId:meta.objectId}),false);
  assert.equal(rows.size,1);
  assert.equal(await service.delete({actorId:'user-1',objectId:meta.objectId}),true);
  assert.equal(await service.get({actorId:'user-1',objectId:meta.objectId}),null);
  assert.equal(objects.size,0);assert.equal(rows.size,0);
});
test('unsupported formats and processors that do not re-encode and strip metadata are rejected',async()=>{
  assert.throws(()=>sniffImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')));
  const {service,input}=fixture({processor:async p=>({bytes:p.bytes,mimeType:'image/jpeg',width:2,height:2,reencoded:false,metadataRemoved:false})});
  await assert.rejects(service.upload({actorId:'user-1',ownerId:'user-1',bytes:input}),/unsafe result/);
});
test('authorization failure and metadata persistence failure do not leave a public object',async()=>{
  const denied=fixture();
  await assert.rejects(denied.service.upload({actorId:'user-2',ownerId:'user-1',bytes:denied.input}),/access denied/);
  const f=fixture();f.service= createMediaService({applicationId:'demo-app',objectStore:{
    async put({objectId,envelope}){f.objects.set(objectId,envelope);return true;},async get(){return null;},async delete({objectId}){f.objects.delete(objectId);return true;}
  },metadataStore:{async insert(){return false;},async find(){return null;},async markDeleting(){return true;},async delete(){return true;}},
  keyProvider:createKeyProvider({activeKeyId:'media-k1',resolveKey:()=>Buffer.alloc(32,0x31)}),
  processImage:async p=>({bytes:p.bytes,mimeType:'image/jpeg',width:2,height:2,reencoded:true,metadataRemoved:true}),
  authorize:async()=>true});
  await assert.rejects(f.service.upload({actorId:'user-1',ownerId:'user-1',bytes:f.input}),/metadata was not stored/);
  assert.equal(f.objects.size,0);
});

test('media upload and deletion enforce and release per-owner durable quota contract',async()=>{
  const quotaService=createMediaQuotaService({store:createInMemoryMediaQuotaStore(),applicationId:'demo-app',maxObjects:1,maxBytes:100});
  const {service,input,objects,rows}=fixture({quotaService});
  const meta=await service.upload({actorId:'user-1',ownerId:'user-1',bytes:input});
  assert.deepEqual((await quotaService.usage({ownerId:'user-1'})).objects,1);
  assert.equal((await quotaService.usage({ownerId:'user-1'})).bytes,input.length);
  await assert.rejects(service.upload({actorId:'user-1',ownerId:'user-1',bytes:input}),e=>e.code==='MEDIA_QUOTA_EXCEEDED');
  assert.equal(objects.size,1);assert.equal(rows.size,1);
  assert.equal(await service.delete({actorId:'user-1',objectId:meta.objectId}),true);
  assert.deepEqual((await quotaService.usage({ownerId:'user-1'})).objects,0);
  assert.deepEqual((await quotaService.usage({ownerId:'user-1'})).bytes,0);
  const next=await service.upload({actorId:'user-1',ownerId:'user-1',bytes:input});
  assert.equal(next.status,'active');
});
test('failed object persistence releases quota reservation when write is known not to have happened',async()=>{
  const quotaService=createMediaQuotaService({store:createInMemoryMediaQuotaStore(),applicationId:'demo-app',maxObjects:1,maxBytes:100});
  const {input}=fixture();
  const keys=createKeyProvider({activeKeyId:'media-k1',resolveKey:()=>Buffer.alloc(32,0x31)});
  const service=createMediaService({applicationId:'demo-app',objectStore:{async put(){return false;},async get(){return null;},async delete(){return true;}},
    metadataStore:{async insert(){return false;},async find(){return null;},async markDeleting(){return true;},async delete(){return true;}},
    keyProvider:keys,processImage:async p=>({bytes:Buffer.from(p.bytes),mimeType:'image/jpeg',width:2,height:2,reencoded:true,metadataRemoved:true}),
    authorize:async()=>true,quotaService});
  await assert.rejects(service.upload({actorId:'u',ownerId:'u',bytes:input}),/not stored/);
  assert.equal((await quotaService.usage({ownerId:'u'})).objects,0);
});

test('media service rejects quota service configured for another application',async()=>{
  const quotaService=createMediaQuotaService({store:createInMemoryMediaQuotaStore(),applicationId:'other-app'});
  assert.throws(()=>fixture({quotaService}),/Invalid media service configuration/);
});
test('uncertain object-store write retains quota reservation until reconciliation',async()=>{
  const quotaService=createMediaQuotaService({store:createInMemoryMediaQuotaStore(),applicationId:'demo-app',maxObjects:1,maxBytes:100});
  const {input}=fixture();
  const service=createMediaService({applicationId:'demo-app',objectStore:{async put(){throw new Error('connection lost after request');},async get(){return null;},async delete(){return true;}},
    metadataStore:{async insert(){return false;},async find(){return null;},async markDeleting(){return true;},async delete(){return true;}},
    keyProvider:createKeyProvider({activeKeyId:'media-k1',resolveKey:()=>Buffer.alloc(32,0x31)}),
    processImage:async p=>({bytes:Buffer.from(p.bytes),mimeType:'image/jpeg',width:2,height:2,reencoded:true,metadataRemoved:true}),
    authorize:async()=>true,quotaService});
  await assert.rejects(service.upload({actorId:'u',ownerId:'u',bytes:input}),/connection lost/);
  assert.equal((await quotaService.usage({ownerId:'u'})).objects,1);
});
