import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {createSharpImageProcessor} from '../packages/media-core/sharp-processor.js';
const process=createSharpImageProcessor({sharp});
const source=()=>sharp({create:{width:24,height:16,channels:3,background:'#123456'}});
const opts={maxOutputBytes:100000,maxDimension:100,maxPixels:10000,stripMetadata:true};
test('real codecs normalize JPEG PNG WebP',async()=>{
 for(const format of ['jpeg','png','webp']){
  const bytes=await source().toFormat(format).toBuffer();
  const result=await process({...opts,bytes,sourceMimeType:'image/'+format});
  const m=await sharp(result.bytes).metadata();
  assert.equal(m.format,format);assert.equal(m.width,24);assert.equal(m.height,16);
 }
});
test('real JPEG orientation and EXIF removal',async()=>{
 const bytes=await source().withMetadata({orientation:6}).withExifMerge({IFD0:{Artist:'Synthetic fixture'}}).jpeg().toBuffer();
 assert.ok((await sharp(bytes).metadata()).exif);
 const result=await process({...opts,bytes,sourceMimeType:'image/jpeg'});
 const m=await sharp(result.bytes).metadata();
 assert.equal(m.width,16);assert.equal(m.height,24);assert.equal(m.exif,undefined);assert.equal(m.icc,undefined);
});
test('real codec rejects malformed or oversized input',async()=>{
 const bytes=await source().jpeg().toBuffer();
 for(const request of [{bytes:bytes.subarray(0,20)},{bytes,maxDimension:10},{bytes,maxPixels:100},{bytes,maxOutputBytes:12},{bytes,sourceMimeType:'image/png'}]){
  await assert.rejects(process({...opts,sourceMimeType:'image/jpeg',...request}));
 }
});

test('real JPEG removes synthetic GPS metadata',async()=>{
 const bytes=await source().withExifMerge({GPS:{GPSLatitudeRef:'N',GPSLatitude:'1/1 2/1 3/1',GPSLongitudeRef:'E',GPSLongitude:'4/1 5/1 6/1'}}).jpeg().toBuffer();
 assert.ok((await sharp(bytes).metadata()).exif);
 const result=await process({...opts,bytes,sourceMimeType:'image/jpeg'});
 assert.equal((await sharp(result.bytes).metadata()).exif,undefined);
});
test('real animated WebP is rejected',async()=>{
 const pixels=Buffer.alloc(24*32*3,120);
 pixels.fill(220,24*16*3);
 const bytes=await sharp(pixels,{raw:{width:24,height:32,channels:3,pageHeight:16}}).webp({delay:[100,100],loop:0}).toBuffer();
 assert.equal((await sharp(bytes).metadata()).pages,2);
 await assert.rejects(process({...opts,bytes,sourceMimeType:'image/webp'}));
});

test('real codec integrates with encrypted media lifecycle',async()=>{
  const {createMediaService}=await import('@nikitiniu5-21/media-core');
  const {createKeyProvider}=await import('@nikitiniu5-21/security-core/key-provider');
  const objects=new Map(),rows=new Map();
  const service=createMediaService({applicationId:'demo-app',
    keyProvider:createKeyProvider({activeKeyId:'media-k1',resolveKey:()=>Buffer.alloc(32,49)}),
    processImage:createSharpImageProcessor({sharp}),
    authorize:async({actorId,ownerId})=>actorId===ownerId,
    objectStore:{async put({objectId,envelope}){objects.set(objectId,structuredClone(envelope));return true;},async get({objectId}){return objects.get(objectId)??null;},async delete({objectId}){objects.delete(objectId);return true;}},
    metadataStore:{async insert(r){rows.set(r.objectId,{...r});return true;},async find(app,id){return rows.get(id)??null;},async markDeleting({objectId}){rows.get(objectId).status='deleting';return true;},async delete({objectId}){rows.delete(objectId);return true;}}
  });
  const bytes=await sharp({create:{width:24,height:16,channels:3,background:'red'}}).jpeg().withMetadata({orientation:6}).toBuffer();
  const meta=await service.upload({actorId:'user-1',ownerId:'user-1',bytes});
  assert.equal(await service.get({actorId:'user-2',objectId:meta.objectId}),null);
  const read=await service.get({actorId:'user-1',objectId:meta.objectId});
  const decoded=await sharp(read.bytes).metadata();
  assert.equal(decoded.width,16);assert.equal(decoded.height,24);assert.equal(decoded.exif,undefined);
  assert.equal(JSON.stringify(objects.get(meta.objectId)).includes(read.bytes.toString('base64')),false);
  assert.equal(await service.delete({actorId:'user-1',objectId:meta.objectId}),true);
  assert.equal(objects.size,0);assert.equal(rows.size,0);
});
