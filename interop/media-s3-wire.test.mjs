import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createS3MediaObjectStore} from '../packages/media-core/s3-store.js';
test('Node and PHP exchange scoped S3 envelopes',async()=>{
 const scope={applicationId:'demo-app',objectId:'12345678-1234-4234-8234-123456789abc'};
 const envelope={version:1,keyId:'synthetic',iv:Buffer.alloc(12).toString('base64'),tag:Buffer.alloc(16).toString('base64'),data:Buffer.from('synthetic ciphertext').toString('base64')};
 let stored;
 const store=createS3MediaObjectStore({transport:{
  async put(r){stored={key:r.key,body:r.body.toString(),etag:'test'};return true;},
  async get(r){assert.equal(r.key,stored.key);return {body:Buffer.from(stored.body),etag:stored.etag};},
  async delete(){return true;}
 }});
 await store.put({...scope,envelope});
 const php=String.raw`
 require 'php/media-core/src/MediaObjectStore.php';
 require 'php/media-core/src/S3MediaObjectStore.php';
 $input=json_decode(stream_get_contents(STDIN),true,16,JSON_THROW_ON_ERROR);
 $row=$input['stored'];
 $s=new SharedPlatform\Media\S3MediaObjectStore(
 function($r)use(&$row){if($r['key']!==$row['key']||($r['ifMatch']??null)!==$row['etag'])throw new RuntimeException('Scope or condition mismatch');$row['body']=$r['body'];return true;},
 function($r)use(&$row){if($r['key']!==$row['key'])throw new RuntimeException('Scope mismatch');return $row;},
 fn($r)=>true);
 $app=$input['scope']['applicationId'];$id=$input['scope']['objectId'];
 $e=$s->get($app,$id);$original=$e;$e['keyId']='php-rotated';
 if(!$s->replace($app,$id,$e))throw new RuntimeException('Replace failed');
 echo json_encode(['original'=>$original,'stored'=>$row],JSON_THROW_ON_ERROR);
 `;
 const result=JSON.parse(execFileSync('php',['-r',php],{input:JSON.stringify({scope,stored}),encoding:'utf8'}));
 assert.deepEqual(result.original,envelope);
 stored=result.stored;
 assert.deepEqual(await store.get(scope),{...envelope,keyId:'php-rotated'});
});
