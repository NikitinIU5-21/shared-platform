import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomBytes} from 'node:crypto';
import {createServer} from 'node:http';
import {readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {once} from 'node:events';
import ssh2 from 'ssh2';
import {S3Client,DeleteObjectCommand,GetObjectCommand,PutObjectCommand} from '@aws-sdk/client-s3';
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
