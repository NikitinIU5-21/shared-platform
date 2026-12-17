import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm,readdir,readFile,writeFile,chmod} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {provisionLocalKey} from '../tools/provision-local-key.mjs';
import {localKeyBackup} from '../tools/local-key-backup.mjs';
import {createFileSecretResolver} from '../packages/security-core/file-secret-resolver.js';
test('offline key backup authenticates scope and restores without overwriting',async()=>{
  const base=await mkdtemp(join(tmpdir(),'key-backup-'));
  const [keyRoot,backupRoot,recoveryRoot,restoreRoot]=['keys','backups','recovery','restored'].map(x=>join(base,x));
  const scope={applicationId:'app',environment:'test',purpose:'media'};
  const wrapScope={...scope,purpose:'key-backup'};
  const c={keyRoot,backupRoot,recoveryRoot,scope,keyId:'key1',recoveryKeyId:'wrap1'};
  try{
    for(const dir of [keyRoot,backupRoot,recoveryRoot,restoreRoot])await mkdir(dir,{mode:0o700});
    provisionLocalKey({rootDir:keyRoot,scope,keyId:c.keyId});
    provisionLocalKey({rootDir:recoveryRoot,scope:wrapScope,keyId:c.recoveryKeyId});
    assert.deepEqual(localKeyBackup({...c,action:'backup'}),{created:true});
    assert.deepEqual(localKeyBackup({...c,action:'verify'}),{verified:true});
    assert.throws(()=>localKeyBackup({...c,action:'backup'}),/already exists/);
    assert.throws(()=>localKeyBackup({...c,action:'restore'}),/already exists/);
    assert.deepEqual(localKeyBackup({...c,action:'restore',keyRoot:restoreRoot}),{created:true});
    const a=createFileSecretResolver({rootDir:keyRoot,scope})({...scope,keyId:c.keyId});
    const b=createFileSecretResolver({rootDir:restoreRoot,scope})({...scope,keyId:c.keyId});
    assert.deepEqual(a,b);a.fill(0);b.fill(0);
    assert.throws(()=>localKeyBackup({...c,action:'backup',backupRoot:keyRoot}),/Separate/);
    const file=join(backupRoot,(await readdir(backupRoot))[0]);
    const blob=await readFile(file);assert.equal(blob.length,64);
    blob[63]^=1;await chmod(file,0o600);await writeFile(file,blob);await chmod(file,0o400);
    assert.throws(()=>localKeyBackup({...c,action:'verify'}),/failed/);
    assert.throws(()=>localKeyBackup({...c,action:'restore',keyRoot:restoreRoot}),/failed/);
    assert.throws(()=>localKeyBackup({...c,action:'verify',scope:{...scope,environment:'prod'}}),/failed/);
  }finally{await rm(base,{recursive:true,force:true});}
});
