import test from 'node:test';
import assert from 'node:assert/strict';
import {createSharpImageProcessor} from '../packages/media-core/sharp-processor.js';
const bytes=Buffer.alloc(32);
const input={bytes,sourceMimeType:'image/jpeg',maxOutputBytes:100,maxDimension:100,maxPixels:10000,stripMetadata:true};
function fixture({source={},output={},info={},data=Buffer.alloc(32),failure=false}={}){
 let calls=0;
 const sharp=(b,opts)=>{
  assert.equal(opts.limitInputPixels,10000);
  const first=calls++===0;
  return {metadata:async()=>({format:'jpeg',width:20,height:30,...(first?source:output)}),autoOrient(){return this},toFormat(f){assert.equal(f,'jpeg');return this},async toBuffer(){if(failure)throw Error('decode failure');return {data,info:{format:'jpeg',width:20,height:30,...info}}}};
 };
 return createSharpImageProcessor({sharp});
}
test('processor contract accepts bounded normalized output',async()=>{
 const result=await fixture()(input);
 assert.equal(result.width,20);assert.equal(result.metadataRemoved,true);assert.equal(result.reencoded,true);
});
test('processor rejects unsafe source and output',async()=>{
 for(const config of [{source:{pages:2}},{source:{width:101}},{source:{format:'gif'}},{output:{exif:Buffer.from('synthetic')}},{output:{xmp:Buffer.from('synthetic')}},{output:{width:21}},{info:{height:101}},{data:Buffer.alloc(101)},{failure:true}]){
  await assert.rejects(fixture(config)(input));
 }
 await assert.rejects(fixture()({...input,stripMetadata:false}));
 await assert.rejects(fixture()({...input,maxPixels:0}));
});
