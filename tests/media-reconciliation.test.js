import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,mkdir,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {createMediaReconciliation} from '../packages/media-core/reconciliation.js';
const hash=v=>createHash('sha256').update(v).digest('hex');
test('bounded reconciliation counts missing, orphan, pending and unsafe entries',async()=>{
  const root=await mkdtemp(join(tmpdir(),'media-recon-'));
  const app='app',a='7f4e3b2a-1c9d-4f6e-8a7b-1234567890ab',b='7f4e3b2a-1c9d-4f6e-8a7b-1234567890ac',c='7f4e3b2a-1c9d-4f6e-8a7b-1234567890ad';
  const dir=join(root,hash(app).slice(0,2),hash(app));
  let ids=[a,b],allow=true,maintain=true,inspected=0;
  const run=createMediaReconciliation({rootDir:root,applicationId:app,listIds:({applicationId,limit})=>{assert.equal(applicationId,app);return ids.slice(0,limit);},inspect:({objectId})=>{assert.equal(objectId,a);inspected++;return {status:'pending',verified:true,usesKey:true};},authorize:()=>allow,canMaintain:()=>maintain});
  try{
    await mkdir(dir,{recursive:true});
    await writeFile(join(dir,hash(a)+'.json'),'{}');
    await writeFile(join(dir,hash(c)+'.json'),'{}');
    await writeFile(join(dir,'.tmp-'+'a'.repeat(32)),'{}');
    await symlink('/nonexistent',join(dir,'link'));
    assert.deepEqual(await run({keyId:'old'}),{complete:true,counts:{metadata:2,files:2,matched:1,missing:1,orphan:1,temporary:1,unexpected:1,verified:1,pending:1,failed:0,usesKey:1},clean:false,retirementAuthorized:false});
    assert.equal(inspected,1);
    assert.deepEqual(await run({keyId:'old',limit:1}),{complete:false,reason:'metadata_limit'});
    assert.deepEqual(await run({keyId:'old',limit:2}),{complete:false,reason:'filesystem_limit'});
    allow=false;await assert.rejects(run({keyId:'old'}),/denied/);
    allow=true;maintain=false;await assert.rejects(run({keyId:'old'}),/denied/);
    maintain=true;ids=[a,a];await assert.rejects(run({keyId:'old'}),/Invalid metadata/);
  }finally{await rm(root,{recursive:true,force:true});}
});
