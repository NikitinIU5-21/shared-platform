import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,chmod,readdir,stat,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {provisionLocalKey} from '../tools/provision-local-key.mjs';
import {createFileSecretResolver} from '../packages/security-core/file-secret-resolver.js';
test('offline key provisioning never overwrites and works with runtime resolver',async()=>{
  const root=await mkdtemp(join(tmpdir(),'provision-'));
  const scope={applicationId:'app/one',environment:'test',purpose:'media'};
  const input={rootDir:root,scope,keyId:'first'};
  const hash=id=>createHash('sha256').update(JSON.stringify([scope.applicationId,scope.environment,scope.purpose,id])).digest('hex')+'.key';
  try{
    await chmod(root,0o700);
    assert.deepEqual(provisionLocalKey(input),{created:true});
    const resolveKey=createFileSecretResolver({rootDir:root,scope});
    const key=resolveKey({...scope,keyId:'first'});
    assert.equal(key.length,32);
    assert.throws(()=>provisionLocalKey(input),/already exists/);
    assert.deepEqual(resolveKey({...scope,keyId:'first'}),key);
    assert.equal((await stat(join(root,hash('first')))).mode&0o7777,0o400);
    assert.equal((await stat(join(root,hash('first')))).nlink,1);
    assert.deepEqual(await readdir(root),[hash('first')]);
    await symlink(join(root,hash('first')),join(root,hash('blocked')));
    assert.throws(()=>provisionLocalKey({...input,keyId:'blocked'}),/already exists/);
    assert.deepEqual(resolveKey({...scope,keyId:'first'}),key);
    await chmod(root,0o755);assert.throws(()=>provisionLocalKey({...input,keyId:'other'}),/Unsafe/);await chmod(root,0o700);
    const cli=spawnSync(process.execPath,['tools/provision-local-key.mjs',root,scope.applicationId,scope.environment,scope.purpose,'second'],{encoding:'utf8'});
    assert.equal(cli.status,0);assert.equal(cli.stdout.trim(),'Key provisioned');assert.equal(cli.stderr,'');
    assert.notDeepEqual(resolveKey({...scope,keyId:'second'}),key);
    const duplicate=spawnSync(process.execPath,['tools/provision-local-key.mjs',root,scope.applicationId,scope.environment,scope.purpose,'second'],{encoding:'utf8'});
    assert.equal(duplicate.status,1);assert.equal(duplicate.stdout,'');assert.equal(duplicate.stderr.trim(),'Key ID already exists');
    assert.equal((await readdir(root)).some(x=>x.startsWith('.provision-')),false);
    key.fill(0);
  }finally{await chmod(root,0o700);await rm(root,{recursive:true,force:true});}
});
