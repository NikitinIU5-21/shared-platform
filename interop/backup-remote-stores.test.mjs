import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomBytes} from 'node:crypto';
import {createServer} from 'node:http';
import {readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {once} from 'node:events';
import ssh2 from 'ssh2';
import {S3Client,DeleteObjectCommand,GetObjectCommand,PutObjectCommand,ListObjectsV2Command} from '@aws-sdk/client-s3';
import {createSftpBackupRemover,createS3BackupRemover,createSftpBackupStorage,createS3BackupStorage} from '../packages/backup-core/remote-stores.js';
import {createBackupStorageRouter} from '../packages/backup-core/index.js';

const bytes = randomBytes(100001);
const scope = {applicationId:'app/a',environment:'test',backupId:'a'.repeat(64)};
const ref = {...scope,size:bytes.length,objectId:createHash('sha256').update(bytes).digest('hex')};
async function exercise(store) {
  assert.equal(store.removeVerified,undefined);
  const put = () => store.put({...ref,bytes});
  assert.deepEqual((await Promise.all([put(),put()])).sort(),['exists','stored']);
  const router = createBackupStorageRouter({targets:{remote:store},authorize:()=>true});
  assert.equal((await router.publish({...scope,bytes,targets:['remote']})).allVerified,true);
  assert.deepEqual(await store.get({...ref,maxBytes:ref.size}),bytes);
  await assert.rejects(store.get({...ref,maxBytes:ref.size-1}));
  await assert.rejects(store.get({...ref,environment:'other',maxBytes:ref.size}));
  await assert.rejects(store.put({...ref,bytes:Buffer.alloc(ref.size)}));
}

test('OpenSSH SFTP exclusive publication and conflict', {timeout:30000}, async () => {
  const client = new ssh2.Client();
  const hostKey = Buffer.from(readFileSync('host.pub','utf8').split(' ')[1],'base64');
  try {
    client.connect({host:'127.0.0.1',port:22222,username:process.env.USER,
      privateKey:readFileSync('identity'),hostVerifier:key=>key.equals(hostKey),readyTimeout:5000});
    await once(client,'ready');
    const sftp = await new Promise((resolve,reject)=>client.sftp((err,ch)=>err?reject(err):resolve(ch)));
    const rootDir = process.env.TEST_SFTP_ROOT;
    const store = createSftpBackupStorage({sftp,rootDir});
    await exercise(store);
    const names = readdirSync(rootDir);
    assert.equal(names.length,1);
    assert.match(names[0],/^[a-f0-9]{64}\.chunk$/);
    const path = rootDir+'/'+names[0];
    const corrupt = Buffer.alloc(ref.size);
    writeFileSync(path,corrupt);
    await assert.rejects(store.put({...ref,bytes}));
    const remover=createSftpBackupRemover({sftp,rootDir,exclusiveAccess:true});
    await assert.rejects(remover.removeVerified(ref));
    assert.deepEqual(readFileSync(path),corrupt);
    writeFileSync(path,bytes);
    assert.equal(await remover.removeVerified({...ref,environment:'other'}),'absent');
    assert.equal(await remover.removeVerified(ref),'removed');
    assert.equal(await remover.removeVerified(ref),'absent');
    assert.deepEqual(readdirSync(rootDir),[]);
  } finally { client.end(); }
});

test('AWS SDK v3 conditional requests against loopback S3 fixture',async () => {
  const objects = new Map();
  let conflict=true, deletes=0;
  const server = createServer(async (req,res)=>{
    const key = req.url.split('?')[0];
    if (req.method === 'PUT') {
      const parts = [];
      for await (const chunk of req) parts.push(chunk);
      if (req.headers['if-none-match'] !== '*') return res.writeHead(400).end();
      if (objects.has(key)) return res.writeHead(412).end('<Error><Code>PreconditionFailed</Code></Error>');
      objects.set(key,Buffer.concat(parts));
      return res.writeHead(200).end();
    }
    if(req.method==='DELETE'){
      deletes++;
      if(req.headers['if-match']!=='"etag-1"') return res.writeHead(400).end();
      if(conflict) return res.writeHead(412).end('<Error><Code>PreconditionFailed</Code></Error>');
      objects.delete(key);
      return res.writeHead(204).end();
    }
    const body = objects.get(key);
    if (!body) return res.writeHead(404).end('<Error><Code>NoSuchKey</Code></Error>');
    res.writeHead(200,{'Content-Length':body.length,ETag:'"etag-1"'}).end(body);
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const client = new S3Client({endpoint:'http://127.0.0.1:'+server.address().port,forcePathStyle:true,
    region:'us-east-1',credentials:{accessKeyId:'fixture',secretAccessKey:'fixture'},maxAttempts:1,requestChecksumCalculation:'WHEN_REQUIRED'});
  try {
    const store = createS3BackupStorage({client,PutObjectCommand,GetObjectCommand,bucket:'test-bucket'});
    await exercise(store);
    assert.equal(objects.size,1);
    const [key] = objects.keys();
    assert.match(key,/^\/test-bucket\/backups\/[a-f0-9]{64}\.chunk$/);
    objects.set(key,Buffer.alloc(ref.size));
    await assert.rejects(store.put({...ref,bytes}));
    assert.deepEqual(objects.get(key),Buffer.alloc(ref.size));
    objects.set(key,Buffer.alloc(ref.size+1));
    await assert.rejects(store.get({...ref,maxBytes:ref.size}));
    const remover=createS3BackupRemover({client,DeleteObjectCommand,GetObjectCommand,bucket:'test-bucket',unversionedConditionalDelete:true});
    await assert.rejects(remover.removeVerified(ref));
    objects.set(key,Buffer.alloc(ref.size));
    await assert.rejects(remover.removeVerified(ref));
    assert.equal(deletes,0);
    objects.set(key,bytes);
    await assert.rejects(remover.removeVerified(ref),e=>e.$metadata?.httpStatusCode===412);
    assert.equal(objects.size,1);
    conflict=false;
    assert.equal(await remover.removeVerified(ref),'removed');
    assert.equal(await remover.removeVerified(ref),'absent');
    assert.equal(deletes,2);
    assert.equal(objects.size,0);
  } finally { client.destroy(); server.close(); }
});

import {createS3PassportStore} from '../packages/backup-core/s3-passport-store.js';
import {createBackupChunkCodec} from '../packages/backup-core/encrypted-chunks.js';
import {createBackupManifestCodec} from '../packages/backup-core/manifest.js';
import {createBackupRecoveryPassport} from '../packages/backup-core/recovery-passport.js';
import {createIndependentRecoveryCatalog} from '../packages/backup-core/recovery-catalog.js';
import {createKeyProvider} from '../packages/security-core/key-provider.js';

test('AWS SDK passport namespace, conditional publication and recovery discovery without SQL',async()=>{
  const objects=new Map();
  const server=createServer(async(req,res)=>{
    const url=new URL(req.url,'http://127.0.0.1');
    const key=url.pathname.replace('/test-bucket/','');
    if(req.method==='PUT'){
      const parts=[];for await(const chunk of req)parts.push(chunk);
      if(req.headers['if-none-match']!=='*')return res.writeHead(400).end();
      if(objects.has(key))return res.writeHead(412).end('<Error><Code>PreconditionFailed</Code></Error>');
      objects.set(key,Buffer.concat(parts));return res.writeHead(200).end();
    }
    if(url.searchParams.get('list-type')==='2'){
      const prefix=url.searchParams.get('prefix'),start=url.searchParams.get('start-after')??'';
      const max=Number(url.searchParams.get('max-keys'));
      if(!prefix||!Number.isInteger(max)||max<1||max>101)return res.writeHead(400).end();
      const names=[...objects.keys()].filter(k=>k.startsWith(prefix)&&k>start).sort();
      const page=names.slice(0,max);
      const xml='<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>test-bucket</Name><Prefix>'+prefix+'</Prefix><KeyCount>'+page.length+'</KeyCount><MaxKeys>'+max+'</MaxKeys><IsTruncated>'+(names.length>page.length)+'</IsTruncated>'+page.map(k=>'<Contents><Key>'+k+'</Key><Size>'+objects.get(k).length+'</Size></Contents>').join('')+'</ListBucketResult>';
      return res.writeHead(200,{'Content-Type':'application/xml'}).end(xml);
    }
    const body=objects.get(key);
    if(!body)return res.writeHead(404).end('<Error><Code>NoSuchKey</Code></Error>');
    res.writeHead(200,{'Content-Length':body.length}).end(body);
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const client=new S3Client({endpoint:'http://127.0.0.1:'+server.address().port,forcePathStyle:true,region:'us-east-1',credentials:{accessKeyId:'fixture',secretAccessKey:'fixture'},maxAttempts:1,requestChecksumCalculation:'WHEN_REQUIRED'});
  try{
    const codec=(id,n)=>createBackupChunkCodec({keyProvider:createKeyProvider({activeKeyId:id,resolveKey:k=>k===id?Buffer.alloc(32,n):null})});
    const manifestCodec=createBackupManifestCodec({chunkCodec:codec('data',3)});
    const passport=createBackupRecoveryPassport({recoveryCodec:codec('recovery',9),manifestCodec,authorize:()=>true});
    async function seal(c){
      const m=manifestCodec.seal({...c,streams:[{streamId:'b'.repeat(64),kind:'files',chunks:[]}]});
      return passport.seal({...c,record:{state:'recorded',targets:['disk'],pin:{reference:m.reference,bytes:m.bytes,eligibleTargets:['disk']},result:{reference:m.reference,chunkCount:0,totalBytes:0,results:[{target:'disk',status:'verified'}],completeTargets:['disk'],allVerified:true}}});
    }
    const store=()=>createS3PassportStore({client,PutObjectCommand,GetObjectCommand,ListObjectsV2Command,bucket:'test-bucket',authorize:()=>true});
    const first=await seal(scope),secondScope={...scope,backupId:'c'.repeat(64)},thirdScope={...scope,backupId:'d'.repeat(64)};
    assert.equal(await store().put({...scope,bytes:first}),'stored');
    assert.equal(await store().put({...scope,bytes:first}),'exists');
    await assert.rejects(store().put({...scope,bytes:await seal(scope)}),/conflict/);
    await store().put({...secondScope,bytes:await seal(secondScope)});
    await store().put({...thirdScope,bytes:await seal(thirdScope)});
    const other={...scope,applicationId:'other'};
    await store().put({...other,bytes:await seal(other)});
    const catalog=createIndependentRecoveryCatalog({stores:{remote:store()},passport,authorize:()=>true});
    const p=await catalog.list({...scope,limit:1});
    assert.deepEqual(p.backupIds,[scope.backupId]);assert.equal(p.nextAfter,scope.backupId);
    const q=await catalog.list({...scope,after:p.nextAfter,limit:2});
    assert.deepEqual(q.backupIds,[secondScope.backupId,thirdScope.backupId]);assert.equal(q.nextAfter,null);
    assert.deepEqual((await catalog.list(other)).backupIds,[other.backupId]);
    const recovered=await catalog.inspect(scope);
    assert.equal(recovered.status,'authenticated');assert.deepEqual(recovered.passportBytes,first);
    assert.equal(recovered.restoreVerified,false);assert.equal(recovered.eligibility,'unknown');
  }finally{client.destroy();server.close();}
});

import {createS3RetirementStore} from '../packages/backup-core/s3-retirement-store.js';
import {createBackupRetirementWitness} from '../packages/backup-core/retirement-witness.js';
test('AWS SDK permanent retirement markers and strict missing-key handling', async()=>{
  const objects=new Map();let ambiguous=false;
  const server=createServer(async(req,res)=>{
    const key=req.url.split('?')[0];
    if(req.method==='PUT'){
      const parts=[];for await(const chunk of req)parts.push(chunk);
      if(req.headers['if-none-match']!=='*')return res.writeHead(400).end();
      if(objects.has(key))return res.writeHead(412).end('<Error><Code>PreconditionFailed</Code></Error>');
      objects.set(key,Buffer.concat(parts));return res.writeHead(200).end();
    }
    const body=objects.get(key);
    if(!body)return res.writeHead(404).end('<Error><Code>'+(ambiguous?'NotFound':'NoSuchKey')+'</Code></Error>');
    return res.writeHead(200,{'Content-Length':body.length}).end(body);
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const client=new S3Client({endpoint:'http://127.0.0.1:'+server.address().port,forcePathStyle:true,region:'us-east-1',credentials:{accessKeyId:'fixture',secretAccessKey:'fixture'},maxAttempts:1,requestChecksumCalculation:'WHEN_REQUIRED'});
  try{
    const stores={one:createS3RetirementStore({client,PutObjectCommand,GetObjectCommand,bucket:'replica-one',authorize:()=>true}),two:createS3RetirementStore({client,PutObjectCommand,GetObjectCommand,bucket:'replica-two',authorize:()=>true})};
    const witness=createBackupRetirementWitness({stores,key:Buffer.alloc(32,7),authorize:()=>true});
    const v={...scope,manifestId:'c'.repeat(64)};
    assert.equal((await witness.inspect(v)).status,'absent');
    ambiguous=true;assert.equal((await witness.inspect(v)).status,'unknown');ambiguous=false;
    assert.equal((await witness.record(v)).allVerified,true);
    assert.equal((await witness.record(v)).allVerified,true);
    assert.equal(objects.size,2);
    assert.equal((await witness.record({...v,manifestId:'d'.repeat(64)})).allVerified,false);
    assert.equal((await witness.inspect(v)).status,'marked');
    assert.equal((await witness.inspect({...v,environment:'other'})).status,'absent');
  }finally{client.destroy();server.close();}
});
