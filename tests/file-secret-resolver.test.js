import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,chmod,symlink,link,unlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {createFileSecretResolver} from '../packages/security-core/file-secret-resolver.js';
import {createRegistryKeyProvider} from '../packages/security-core/registry-key-provider.js';
test('private file secret resolver enforces scope, file permissions and registry',async()=>{
  const root=await mkdtemp(join(tmpdir(),'secret-resolver-'));
  const scope={applicationId:'app/one',environment:'test',purpose:'media'};
  const path=id=>join(root,createHash('sha256').update(JSON.stringify([scope.applicationId,scope.environment,scope.purpose,id])).digest('hex')+'.key');
  const key=Buffer.alloc(32,7),input={...scope,keyId:'live'};
  try{
    await chmod(root,0o700);
    await writeFile(path('live'),key,{mode:0o400});
    await writeFile(path('staged'),key,{mode:0o400});
    const resolveKey=createFileSecretResolver({rootDir:root,scope});
    assert.deepEqual(resolveKey(input),key);
    assert.throws(()=>resolveKey({...input,environment:'prod'}),/unavailable/);
    const p=await createRegistryKeyProvider({scope,store:{read:()=>({revision:1,registry:[{keyId:'live',state:'active'},{keyId:'staged',state:'staged'}]})},expectedActiveKeyId:'live',resolveKey,allowRevision:()=>true});
    assert.deepEqual(p.getActiveKey().key,key);assert.throws(()=>p.getKey('staged'),/unavailable/);
    await chmod(path('live'),0o440);assert.throws(()=>resolveKey(input),/unavailable/);
    await chmod(path('live'),0o400);
    await link(path('live'),path('hardlink'));assert.throws(()=>resolveKey(input),/unavailable/);
    await unlink(path('hardlink'));
    await symlink(path('live'),path('symlink'));assert.throws(()=>resolveKey({...input,keyId:'symlink'}),/unavailable/);
    await writeFile(path('short'),Buffer.alloc(31),{mode:0o400});assert.throws(()=>resolveKey({...input,keyId:'short'}),/unavailable/);
    await chmod(root,0o755);assert.throws(()=>resolveKey(input),/unavailable/);
    await chmod(root,0o700);assert.deepEqual(resolveKey(input),key);
  }finally{await chmod(root,0o700);await rm(root,{recursive:true,force:true});}
});
