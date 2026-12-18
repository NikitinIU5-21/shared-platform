import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,chmod} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {verifyBackupRestoreStage} from '../packages/backup-core/recovery-integrity.js';

const hash=value=>createHash('sha256').update(value).digest('hex');
const app='integrity-test',environment='synthetic',backupId='a'.repeat(64),manifestId='b'.repeat(64);
const one='1'.repeat(64),two='2'.repeat(64);
async function fixture(){
  const stagingRoot=await mkdtemp(join(tmpdir(),'backup-integrity-'));
  const directory=join(stagingRoot,'restore-fixture');
  await mkdir(directory,{mode:0o700});
  const data1=Buffer.from('synthetic-postgresql-dump');
  const data2=Buffer.from('synthetic-photo-archive');
  await writeFile(join(directory,one+'.stream'),data1,{mode:0o600,flag:'wx'});
  await writeFile(join(directory,two+'.stream'),data2,{mode:0o600,flag:'wx'});
  const expectedStreams=[{streamId:one,kind:'postgresql'},{streamId:two,kind:'files'}];
  const staged={applicationId:app,environment,backupId,manifestId,status:'staged',directory,totalBytes:data1.length+data2.length,restoreVerified:false,
    streams:[{streamId:one,kind:'postgresql',path:join(directory,one+'.stream'),size:data1.length,sha256:hash(data1)},
      {streamId:two,kind:'files',path:join(directory,two+'.stream'),size:data2.length,sha256:hash(data2)}]};
  return {stagingRoot,directory,staged,expectedStreams,data1,data2};
}
test('independently verifies exact staged stream set, modes, sizes and plaintext digests',async()=>{
  const f=await fixture();
  try{
    const result=await verifyBackupRestoreStage(f);
    assert.equal(result.status,'integrity-verified');
    assert.equal(result.integrityVerified,true);
    assert.equal(result.restoreVerified,false);
    assert.equal(result.totalBytes,f.staged.totalBytes);
    assert.deepEqual(result.streams.map(x=>x.streamId),[one,two]);
    assert.ok(Object.isFrozen(result)&&Object.isFrozen(result.streams[0]));
  }finally{await rm(f.stagingRoot,{recursive:true,force:true});}
});
test('rejects changed bytes even when file size remains the same',async()=>{
  const f=await fixture();
  try{
    await writeFile(join(f.directory,one+'.stream'),Buffer.alloc(f.data1.length,0x78));
    await assert.rejects(verifyBackupRestoreStage(f),/digest mismatch/);
  }finally{await rm(f.stagingRoot,{recursive:true,force:true});}
});
test('rejects missing and unexpected staged files',async()=>{
  const f=await fixture();
  try{
    await rm(join(f.directory,two+'.stream'));
    await assert.rejects(verifyBackupRestoreStage(f));
    await writeFile(join(f.directory,two+'.stream'),f.data2,{mode:0o600});
    await writeFile(join(f.directory,'unexpected'),Buffer.from('extra'),{mode:0o600});
    await assert.rejects(verifyBackupRestoreStage(f));
  }finally{await rm(f.stagingRoot,{recursive:true,force:true});}
});
test('rejects path substitution, wrong stream profile and changed aggregate size',async()=>{
  const f=await fixture();
  try{
    await assert.rejects(verifyBackupRestoreStage({...f,staged:{...f.staged,directory:tmpdir()}}));
    await assert.rejects(verifyBackupRestoreStage({...f,expectedStreams:[{streamId:one,kind:'files'},{streamId:two,kind:'files'}]}));
    await assert.rejects(verifyBackupRestoreStage({...f,staged:{...f.staged,totalBytes:f.staged.totalBytes+1}}),/total byte count/);
  }finally{await rm(f.stagingRoot,{recursive:true,force:true});}
});
test('rejects permissive file permissions and tampered digest metadata',async()=>{
  const f=await fixture();
  try{
    await chmod(join(f.directory,one+'.stream'),0o644);
    await assert.rejects(verifyBackupRestoreStage(f));
    await chmod(join(f.directory,one+'.stream'),0o600);
    f.staged.streams[0].sha256='f'.repeat(64);
    await assert.rejects(verifyBackupRestoreStage(f),/digest mismatch/);
  }finally{await rm(f.stagingRoot,{recursive:true,force:true});}
});
