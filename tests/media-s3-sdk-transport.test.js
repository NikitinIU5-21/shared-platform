import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {createS3SdkTransport} from '../packages/media-core/s3-sdk-transport.js';
class Command{constructor(input){this.input=input;}}
function fixture(send){return createS3SdkTransport({client:{send},bucket:'private-test',PutObjectCommand:Command,GetObjectCommand:Command,DeleteObjectCommand:Command});}
test('conditional S3 commands do not expose public ACL',async()=>{
 const calls=[],t=fixture(async c=>{calls.push(c.input);return {};});
 await t.put({key:'test',body:Buffer.from('x'),ifNoneMatch:'*'});
 await t.put({key:'test',body:Buffer.from('y'),ifMatch:'"etag"'});
 assert.equal(calls[0].IfNoneMatch,'*');assert.equal(calls[1].IfMatch,'"etag"');
 assert.equal('ACL' in calls[0],false);
 await assert.rejects(t.put({key:'test',body:Buffer.from('x')}));
 assert.equal(await t.delete({key:'test'}),true);
});
test('S3 transport distinguishes missing and precondition errors',async()=>{
 const error=(name,status)=>Object.assign(new Error(name),{name,$metadata:{httpStatusCode:status}});
 assert.equal(await fixture(async()=>{throw error('NoSuchKey',404);}).get({key:'x',maxBytes:10}),null);
 assert.equal(await fixture(async()=>{throw error('PreconditionFailed',412);}).put({key:'x',body:Buffer.from('x'),ifNoneMatch:'*'}),false);
 await assert.rejects(fixture(async()=>{throw error('AccessDenied',403);}).get({key:'x',maxBytes:10}));
 await assert.rejects(fixture(async()=>{throw error('NoSuchBucket',404);}).get({key:'x',maxBytes:10}));
});
test('bounded S3 stream rejects oversize and truncated responses',async()=>{
 const read=(chunks,length)=>{const body=Readable.from(chunks.map(x=>Buffer.from(x)));return {body,t:fixture(async()=>({Body:body,ETag:'"test"',ContentLength:length}))};};
 const good=read(['ab','cd'],4);
 assert.deepEqual(await good.t.get({key:'x',maxBytes:4}),{body:Buffer.from('abcd'),etag:'"test"'});
 for(const [chunks,length] of [[['abc','def'],undefined],[['ab'],3],[['a'],100]]){
  const f=read(chunks,length);await assert.rejects(f.t.get({key:'x',maxBytes:4}));assert.equal(f.body.destroyed,true);
 }
});
