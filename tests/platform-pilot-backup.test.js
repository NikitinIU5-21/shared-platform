import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,readdir,rm,realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createKeyProvider} from '@nikitiniu5-21/security-core/key-provider';
import {createBackupStorageRouter} from '@nikitiniu5-21/backup-core';
import {createFilesystemBackupStorage} from '@nikitiniu5-21/backup-core/filesystem-store';
import {createBackupProducer} from '@nikitiniu5-21/backup-core/producer';
import {createBackupChunkCodec} from '@nikitiniu5-21/backup-core/encrypted-chunks';
import {createBackupManifestCodec} from '@nikitiniu5-21/backup-core/manifest';
import {createBackupRecoveryPassport} from '@nikitiniu5-21/backup-core/recovery-passport';
import {createBackupRestore} from '@nikitiniu5-21/backup-core/restore';

test('synthetic backup survives filesystem adapter reconstruction and restores staged bytes',async()=>{
  const root=await mkdtemp(join(await realpath(tmpdir()),'platform-backup-'));
  const scope={applicationId:'pilot',environment:'test',backupId:'1'.repeat(64),actor:'pilot-worker'};
  const targets=['primary','mirror'];
  const streamId='2'.repeat(64);
  const bytes=Buffer.from('synthetic-pilot-backup-fixture');
  const authorize=v=>v.applicationId===scope.applicationId&&v.environment==='test'&&v.actor===scope.actor;
  const codec=(name,n)=>createBackupChunkCodec({keyProvider:createKeyProvider({activeKeyId:name,resolveKey:id=>id===name?Buffer.alloc(32,n):null})});
  const stagingRoot=join(root,'staging');
  const makeAdapters=()=>{
    const chunkCodec=codec('pilot-data',8),recoveryCodec=codec('pilot-recovery',9);
    const manifestCodec=createBackupManifestCodec({chunkCodec});
    return {chunkCodec,manifestCodec,
      passportCodec:createBackupRecoveryPassport({recoveryCodec,manifestCodec,authorize}),
      router:createBackupStorageRouter({authorize,targets:Object.fromEntries(targets.map(t=>[t,createFilesystemBackupStorage({rootDir:join(root,t)})]))})};
  };
  try{
    for(const dir of [...targets,'staging'])await mkdir(join(root,dir),{mode:0o700});
    let pin,result,recordTargets,reserved=false;
    const a=makeAdapters();
    const produce=createBackupProducer({...a,authorize,
      reserveId:v=>{if(reserved)return false;reserved=true;recordTargets=v.targets;return true;},
      pinManifest:v=>{pin=v;return true;},
      recordResult:v=>{result=v.result;return true;}});
    const produced=await produce({...scope,targets,sources:[{streamId,kind:'opaque',*open(){yield bytes;}}]});
    assert.equal(produced.allVerified,true);
    assert.deepEqual(produced.completeTargets,targets);
    assert.equal(produced.totalBytes,bytes.length);
    const passportBytes=await a.passportCodec.seal({...scope,record:{state:'recorded',targets:recordTargets,pin,result}});
    const passportPath=join(root,'passport.bin');
    await writeFile(passportPath,passportBytes,{mode:0o600});
    for(const target of targets){
      const files=await readdir(join(root,target));
      assert.equal(files.length,2);
      for(const name of files){
        const stored=await readFile(join(root,target,name));
        assert.equal(stored.includes(bytes),false);
      }
    }
    // Simulate losing the primary copy; reconstruct all codecs and stores.
    for(const name of await readdir(join(root,'primary')))await rm(join(root,'primary',name));
    const b=makeAdapters();
    const restore=createBackupRestore({...b,authorize,stagingRoot,expectedStreams:[{streamId,kind:'opaque'}],
      // Test-only host guard; no production retention service.
      withRecoveryGuard:async(v,fn)=>fn(async()=>{})});
    const input={...scope,passportBytes:await readFile(passportPath)};
    await assert.rejects(restore({...input,actor:'other'}),/denied/);
    await assert.rejects(restore({...input,applicationId:'other'}),/denied/);
    const tampered=Buffer.from(input.passportBytes);tampered[tampered.length-1]^=1;
    await assert.rejects(restore({...input,passportBytes:tampered}));
    assert.deepEqual(await readdir(stagingRoot),[]);
    const staged=await restore(input);
    assert.equal(staged.status,'staged');
    assert.equal(staged.restoreVerified,false);
    assert.deepEqual(staged.targetsUsed,['mirror']);
    assert.deepEqual(await readFile(staged.streams[0].path),bytes);
    await rm(staged.directory,{recursive:true});
    for(const name of await readdir(join(root,'mirror')))await rm(join(root,'mirror',name));
    await assert.rejects(restore(input),/No authenticated backup object/);
    assert.deepEqual(await readdir(stagingRoot),[]);
  }finally{await rm(root,{recursive:true,force:true});}
});
