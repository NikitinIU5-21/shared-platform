import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {Readable} from 'node:stream';
import {createS3BackupStorage,createSftpBackupStorage} from '../packages/backup-core/remote-stores.js';

const bytes = Buffer.from('fixture');
const ref = {applicationId:'app',environment:'prod',backupId:'e'.repeat(64),size:bytes.length,
  objectId:createHash('sha256').update(bytes).digest('hex')};
class Command {constructor(input){this.input=input;}}
const s3 = send => createS3BackupStorage({client:{send},GetObjectCommand:Command,PutObjectCommand:Command,bucket:'backup-fixture'});

test('S3 bounds, malformed objects and non-collision failures',async()=>{
  let calls=0;
  const store=s3(async command=>{
    calls++;
    assert.equal(command.input.IfNoneMatch,'*');
    throw Object.assign(Error('offline'),{$metadata:{httpStatusCode:503}});
  });
  await assert.rejects(store.put({...ref,bytes}),/offline/);
  await assert.rejects(store.put({...ref,backupId:'../',bytes}));
  await assert.rejects(store.get({...ref,maxBytes:4194305}));
  assert.equal(calls,1);
  for(const data of [bytes.subarray(1),Buffer.concat([bytes,bytes]),Buffer.alloc(bytes.length)]){
    const Body=Readable.from([data]);
    await assert.rejects(s3(async()=>({Body,ContentLength:ref.size})).get({...ref,maxBytes:ref.size}));
    assert.equal(Body.destroyed,true);
  }
});

test('SFTP failed writes close and unlink only owned staging files',async()=>{
  const ops=[];
  const sftp={
    open(path,flags,attrs,cb){assert.equal(flags,'wx');ops.push(path);cb(null,Buffer.from('h'));},
    write(...args){args.at(-1)(Error('transfer interrupted'));},
    close(handle,cb){ops.push('closed');cb();},
    unlink(path,cb){ops.push(path);cb();},
    lstat(){},read(){},ext_openssh_hardlink(){throw Error('unexpected link');}
  };
  assert.throws(()=>createSftpBackupStorage({sftp,rootDir:'/tmp/../other'}));
  const store=createSftpBackupStorage({sftp,rootDir:'/private'});
  await assert.rejects(store.put({...ref,bytes}),/transfer interrupted/);
  assert.match(ops[0],/^\/private\/\.upload-/);
  assert.deepEqual(ops,[ops[0],'closed',ops[0]]);
});
