import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {createBackupRestore} from '../packages/backup-core/restore.js';
import {createBackupStorageRouter} from '../packages/backup-core/index.js';
import {createBackupChunkCodec} from '../packages/backup-core/encrypted-chunks.js';
import {createBackupManifestCodec} from '../packages/backup-core/manifest.js';
import {createBackupRecoveryPassport} from '../packages/backup-core/recovery-passport.js';
import {createKeyProvider} from '../packages/security-core/key-provider.js';

const hash=b=>createHash('sha256').update(b).digest('hex');
test('passport recovery authenticates every ordered chunk, falls back and removes incomplete staging',async()=>{
  const stagingRoot=await mkdtemp(join(tmpdir(),'restore-'));
  const scope={applicationId:'restore',environment:'test',backupId:'1'.repeat(64)};
  const targets=['primary','mirror'];
  const streamId='2'.repeat(64),emptyId='3'.repeat(64);
  let keyAvailable=true;
  const codec=(name,n)=>createBackupChunkCodec({keyProvider:createKeyProvider({activeKeyId:name,resolveKey:id=>id===name&&(name!=='data'||keyAvailable)?Buffer.alloc(32,n):null})});
  const chunkCodec=codec('data',8),recoveryCodec=codec('recovery',9);
  const manifestCodec=createBackupManifestCodec({chunkCodec});
  let allowed=true,hold=true,expireAfter=Infinity,checks=0;
  const authorize=v=>allowed&&v.applicationId===scope.applicationId&&v.environment===scope.environment;
  const passportCodec=createBackupRecoveryPassport({recoveryCodec,manifestCodec,authorize});
  const objects=new Map();
  const data=[Buffer.from('fixture-'),Buffer.from('part-two')];
  let reads=0;
  const refs=data.map((bytes,index)=>{
    const cipher=chunkCodec.encrypt({...scope,streamId,index,bytes});
    const objectId=hash(cipher);
    objects.set(objectId,cipher);
    return {objectId,size:cipher.length,keyId:'data',plainSize:bytes.length};
  });
  const sealed=manifestCodec.seal({...scope,streams:[{streamId,kind:'files',chunks:refs},{streamId:emptyId,kind:'opaque',chunks:[]}]});
  const {reference,manifest}=sealed;
  objects.set(reference.objectId,sealed.bytes);
  const passportBytes=await passportCodec.seal({...scope,record:{state:'recorded',targets,
    pin:{reference,bytes:sealed.bytes,eligibleTargets:targets},result:{reference,completeTargets:targets,
      chunkCount:manifest.chunkCount,totalBytes:manifest.totalBytes,allVerified:true,results:targets.map(target=>({target,status:'verified'}))}}});
  const missing=new Set();
  const router=createBackupStorageRouter({authorize,targets:{
    primary:{put(){assert.fail();},get(v){reads++;if(v.objectId===reference.objectId)throw Error('offline');return Buffer.alloc(v.size);}},
    mirror:{put(){assert.fail();},get(v){reads++;if(missing.has(v.objectId))throw Error('missing');return objects.get(v.objectId);}}
  }});
  const expectedStreams=[{streamId,kind:'files'},{streamId:emptyId,kind:'opaque'}];
  const options={router,passportCodec,manifestCodec,chunkCodec,authorize,stagingRoot,expectedStreams,
    withRecoveryGuard:async(v,fn)=>{
      if(!hold)throw Error('retired');
      return fn(async()=>{if(++checks>=expireAfter)throw Error('guard lost');});
    }};
  const restore=createBackupRestore(options);
  const input={...scope,passportBytes};
  const empty=async()=>assert.deepEqual(await readdir(stagingRoot),[]);
  try {
    hold=false;await assert.rejects(restore(input),/retired/);assert.equal(reads,0);hold=true;
    await assert.rejects(restore({...input,backupId:'4'.repeat(64)}));
    assert.equal(reads,0);
    const bad=Buffer.from(passportBytes);bad[bad.length-1]^=1;
    await assert.rejects(restore({...input,passportBytes:bad}));
    assert.equal(reads,0);
    await assert.rejects(createBackupRestore({...options,maxBytes:1})(input));
    await assert.rejects(createBackupRestore({...options,expectedStreams:expectedStreams.slice(0,1)})(input));
    await empty();
    const result=await restore(input);
    assert.equal(result.status,'staged');assert.equal(result.restoreVerified,false);
    assert.deepEqual(result.targetsUsed,['mirror']);
    assert.equal(result.manifestId,reference.objectId);
    assert.equal((await stat(result.directory)).mode&0o777,0o700);
    assert.deepEqual(await readFile(result.streams[0].path),Buffer.concat(data));
    assert.equal(result.streams[0].sha256,hash(Buffer.concat(data)));
    assert.equal((await stat(result.streams[0].path)).mode&0o777,0o600);
    assert.equal((await readFile(result.streams[1].path)).length,0);
    await rm(result.directory,{recursive:true});
    missing.add(refs[1].objectId);
    await assert.rejects(restore(input),/No authenticated/);await empty();
    missing.clear();checks=0;expireAfter=10;
    await assert.rejects(restore(input),/guard lost/);await empty();
    checks=0;expireAfter=Infinity;
    const manifestBytes=objects.get(reference.objectId);
    const corrupt=Buffer.from(manifestBytes);corrupt[corrupt.length-1]^=1;
    objects.set(reference.objectId,corrupt);
    await assert.rejects(restore(input));await empty();
    objects.set(reference.objectId,manifestBytes);
    keyAvailable=false;
    await assert.rejects(restore(input));await empty();
    keyAvailable=true;
    const retried=await restore(input);
    assert.equal(retried.status,'staged');
    assert.equal(retried.restoreVerified,false);
    assert.deepEqual(await readFile(retried.streams[0].path),Buffer.concat(data));
    await rm(retried.directory,{recursive:true});await empty();
    allowed=false;await assert.rejects(restore(input),/denied/);await empty();
  } finally {await rm(stagingRoot,{recursive:true,force:true});}
});
