import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {mkdtemp,mkdir,symlink,lstat,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createFilesystemMediaObjectStore} from '@nikitiniu5-21/media-core/filesystem-store';

const envelope={version:1,keyId:'media-key-1',iv:Buffer.alloc(12,1).toString('base64'),
  tag:Buffer.alloc(16,2).toString('base64'),data:Buffer.from('encrypted-ciphertext').toString('base64')};
const hash=value=>createHash('sha256').update(value,'utf8').digest('hex');
async function withStore(run){
  const root=await mkdtemp(join(tmpdir(),'shared-media-'));
  try{await run(root,createFilesystemMediaObjectStore({rootDir:root}));}
  finally{await rm(root,{recursive:true,force:true});}
}

test('filesystem store writes private envelopes, isolates apps and deletes idempotently',async()=>{
  await withStore(async(root,store)=>{
    const objectId=randomUUID();
    assert.equal(await store.put({applicationId:'app-one',objectId,envelope}),true);
    assert.deepEqual(await store.get({applicationId:'app-one',objectId}),envelope);
    assert.equal(await store.get({applicationId:'app-two',objectId}),null);
    assert.equal(await store.put({applicationId:'app-one',objectId,envelope}),false);
    const appHash=hash('app-one'),objectHash=hash(objectId);
    const file=join(root,appHash.slice(0,2),appHash,objectHash+'.json');
    const stat=await lstat(file);
    assert.equal(stat.isFile(),true);assert.equal(stat.mode&0o777,0o600);
    const raw=await readFile(file,'utf8');
    assert.equal(raw.includes(Buffer.from(envelope.data,'base64').toString('utf8')),false);
    assert.equal(await store.delete({applicationId:'app-one',objectId}),true);
    assert.equal(await store.delete({applicationId:'app-one',objectId}),true);
    assert.equal(await store.get({applicationId:'app-one',objectId}),null);
  });
});

test('filesystem store hashes identifiers and never follows a symlink object',async()=>{
  await withStore(async(root,store)=>{
    const applicationId='../escape/../../app',objectId=randomUUID();
    const appHash=hash(applicationId),objectHash=hash(objectId);
    const dir=join(root,appHash.slice(0,2),appHash);
    await mkdir(dir,{recursive:true});
    const target=join(dir,objectHash+'.json');
    await symlink('/etc/passwd',target);
    await assert.rejects(store.get({applicationId,objectId}));
    assert.equal(await store.put({applicationId,objectId,envelope}),false);
    assert.equal(await store.delete({applicationId,objectId}),true);
    assert.equal((await lstat(target).catch(()=>null)),null);
  });
});

test('filesystem store rejects malformed envelopes and unsafe roots',async()=>{
  await withStore(async(root,store)=>{
    await assert.rejects(store.put({applicationId:'app',objectId:randomUUID(),envelope:{...envelope,version:2}}),/envelope/);
    await assert.rejects(store.put({applicationId:'app',objectId:'../../escape',envelope}),/object ID/);
    await assert.rejects(store.put({applicationId:'app',objectId:randomUUID(),envelope:{...envelope,iv:'bad'}}),/envelope/);
    await assert.rejects(store.put({applicationId:'app',objectId:randomUUID(),envelope:{...envelope,plaintext:'must-not-be-stored'}}),/envelope/);
  });
});
