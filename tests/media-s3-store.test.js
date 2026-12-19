import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createS3MediaObjectStore} from '../packages/media-core/s3-store.js';
const id='12345678-1234-4234-8234-123456789abc';
const envelope={version:1,keyId:'test',iv:Buffer.alloc(12).toString('base64'),tag:Buffer.alloc(16).toString('base64'),data:Buffer.from('synthetic ciphertext').toString('base64')};
function fixture(){
 const rows=new Map();let seq=0;
 const transport={
  async put({key,body,ifNoneMatch,ifMatch}){const old=rows.get(key);if(ifNoneMatch==='*'&&old||ifMatch!==undefined&&old?.etag!==ifMatch)return false;rows.set(key,{body:Buffer.from(body),etag:String(++seq)});return true;},
  async get({key}){return rows.get(key)??null;},
  async delete({key}){rows.delete(key);return true;}
 };
 return {rows,transport,store:createS3MediaObjectStore({transport,maxObjectBytes:1024})};
}
test('S3 encrypted lifecycle and application isolation',async()=>{
 const {store,rows}=fixture(),a={applicationId:'app-a',objectId:id},b={...a,applicationId:'app-b'};
 assert.equal(await store.put({...a,envelope}),true);
 assert.equal(await store.put({...a,envelope}),false);
 assert.equal(await store.get(b),null);
 assert.deepEqual(await store.get(a),envelope);
 assert.match([...rows.keys()][0],/^media\/v1\/[a-f0-9]{64}\/[a-f0-9]{64}\.json$/);
 const next={...envelope,keyId:'rotated'};
 assert.equal(await store.replace({...a,envelope:next}),true);
 assert.deepEqual(await store.get(a),next);
 assert.equal(await store.replace({...b,envelope}),false);
 assert.equal(await store.delete(a),true);assert.equal(await store.delete(a),true);
 assert.equal(await store.get(a),null);
});
test('S3 rejects invalid scope, plaintext, oversized and corrupt objects',async()=>{
 const {store,rows}=fixture(),a={applicationId:'app-a',objectId:id};
 await assert.rejects(store.put({...a,objectId:'../bad',envelope}));
 await assert.rejects(store.put({...a,envelope:{data:'plaintext'}}));
 await assert.rejects(store.put({...a,envelope:{...envelope,data:Buffer.alloc(1000).toString('base64')}}));
 await store.put({...a,envelope});
 const row=[...rows.values()][0];row.body=Buffer.from('{}');
 await assert.rejects(store.get(a));
});
test('S3 replacement refuses concurrent ETag change and propagates transport errors',async()=>{
 const {store,transport,rows}=fixture(),a={applicationId:'app-a',objectId:id};
 await store.put({...a,envelope});
 const put=transport.put;
 transport.put=async req=>{[...rows.values()][0].etag='changed';return put(req);};
 assert.equal(await store.replace({...a,envelope:{...envelope,keyId:'next'}}),false);
 transport.get=async()=>{throw new Error('denied');};
 await assert.rejects(store.get(a),/denied/);
});
