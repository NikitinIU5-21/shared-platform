import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {S3Client,PutObjectCommand,GetObjectCommand,DeleteObjectCommand} from '@aws-sdk/client-s3';
import {createS3SdkTransport} from '../packages/media-core/s3-sdk-transport.js';
test('real AWS SDK serializes conditional S3 operations',async()=>{
 let body=null,etag='"one"',seen=[];
 const server=createServer(async(req,res)=>{
  seen.push({method:req.method,headers:req.headers});
  if(req.method==='PUT'){
   const chunks=[];for await(const chunk of req)chunks.push(chunk);
   if((req.headers['if-none-match']==='*'&&body!==null)||(req.headers['if-match']&&req.headers['if-match']!==etag)){
    res.writeHead(412,{'Content-Type':'application/xml'});res.end('<Error><Code>PreconditionFailed</Code></Error>');return;
   }
   body=Buffer.concat(chunks);res.writeHead(200,{ETag:etag});res.end();
  }else if(req.method==='GET'){
   if(body===null){res.writeHead(404,{'Content-Type':'application/xml'});res.end('<Error><Code>NoSuchKey</Code></Error>');return;}
   res.writeHead(200,{ETag:etag,'Content-Length':body.length});res.end(body);
  }else if(req.method==='DELETE'){body=null;res.writeHead(204);res.end();}
  else{res.writeHead(405);res.end();}
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const client=new S3Client({endpoint:'http://127.0.0.1:'+server.address().port,region:'us-east-1',forcePathStyle:true,credentials:{accessKeyId:'synthetic',secretAccessKey:'synthetic'},maxAttempts:1,requestChecksumCalculation:'WHEN_REQUIRED',responseChecksumValidation:'WHEN_REQUIRED'});
 try{
  const t=createS3SdkTransport({client,bucket:'private-test',PutObjectCommand,GetObjectCommand,DeleteObjectCommand});
  assert.equal(await t.get({key:'fixture',maxBytes:100}),null);
  assert.equal(await t.put({key:'fixture',body:Buffer.from('abc'),ifNoneMatch:'*'}),true);
  assert.equal(await t.put({key:'fixture',body:Buffer.from('abc'),ifNoneMatch:'*'}),false);
  assert.deepEqual(await t.get({key:'fixture',maxBytes:3}),{body:Buffer.from('abc'),etag});
  await assert.rejects(t.get({key:'fixture',maxBytes:2}));
  assert.equal(await t.put({key:'fixture',body:Buffer.from('def'),ifMatch:etag}),true);
  assert.equal(await t.delete({key:'fixture'}),true);
  assert.equal(await t.get({key:'fixture',maxBytes:100}),null);
  assert.ok(seen.some(r=>r.headers['if-match']===etag));
 }finally{client.destroy();await new Promise(resolve=>server.close(resolve));}
});
