import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {provisionLocalKey} from '../tools/provision-local-key.mjs';
import {localKeyBackup} from '../tools/local-key-backup.mjs';
import {runKeySetRecoveryDrill} from '../tools/key-set-recovery-drill.mjs';
test('all registered keys are verified before isolated restore; registry drift blocks completion',async()=>{
  const base=await mkdtemp(join(tmpdir(),'set-recovery-'));
  const [keyRoot,backupRoot,recoveryRoot,restoreRoot,secondRoot]=['keys','backups','recovery','restored','second'].map(x=>join(base,x));
  const scope={applicationId:'app',environment:'test',purpose:'media'};
  const registry=[{keyId:'live',state:'active'},{keyId:'old',state:'decrypt_only'},{keyId:'next',state:'staged'},{keyId:'pending',state:'retirement_pending'},{keyId:'retired',state:'retired'}];
  let revision=4,allow=true;
  const c={scope,store:{read:async()=>({revision,registry})},keyRoot,backupRoot,recoveryRoot,restoreRoot,recoveryKeyId:'wrap',fenceId:'test-fence',authorize:()=>true,canMaintain:()=>allow};
  try{
    for(const dir of [keyRoot,backupRoot,recoveryRoot,restoreRoot,secondRoot])await mkdir(dir,{mode:0o700});
    provisionLocalKey({rootDir:recoveryRoot,scope:{...scope,purpose:'key-backup'},keyId:'wrap'});
    for(const {keyId} of registry)provisionLocalKey({rootDir:keyRoot,scope,keyId});
    for(const {keyId} of registry.slice(0,3))localKeyBackup({...c,keyId,action:'backup'});
    await assert.rejects(runKeySetRecoveryDrill(c),/failed/);
    assert.deepEqual(await readdir(restoreRoot),[]);
    localKeyBackup({...c,keyId:'pending',action:'backup'});
    localKeyBackup({...c,keyId:'retired',action:'backup'});
    assert.deepEqual(await runKeySetRecoveryDrill(c),{completed:true,revision:4,counts:{registered:5,verified:5,restored:5,roundTrip:5},applicationDataVerified:false,retirementAuthorized:false});
    await assert.rejects(runKeySetRecoveryDrill(c),/empty/);
    allow=false;await assert.rejects(runKeySetRecoveryDrill({...c,restoreRoot:secondRoot}),/denied/);allow=true;
    let reads=0;
    await assert.rejects(runKeySetRecoveryDrill({...c,restoreRoot:secondRoot,store:{read:async()=>({revision:++reads,registry})}}),/Registry changed/);
    assert.deepEqual(await readdir(secondRoot),[]);
    await assert.rejects(runKeySetRecoveryDrill({...c,restoreRoot:keyRoot}),/Separate/);
  }finally{await rm(base,{recursive:true,force:true});}
});
