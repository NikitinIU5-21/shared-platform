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
