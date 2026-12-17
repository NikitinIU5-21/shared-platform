import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,mkdir,writeFile,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {createPagedMediaInventory} from '../packages/media-core/paged-inventory.js';
const hash=v=>createHash('sha256').update(v).digest('hex');
test('paged media inventory continues without an overall metadata cap',async()=>{
  const root=await mkdtemp(join(tmpdir(),'media-pages-')),app='app';
  const ids=Array.from({length:2005},(_,i)=>'7f4e3b2a-1c9d-4f6e-8a7b-'+i.toString(16).padStart(12,'0'));
  const dir=join(root,hash(app).slice(0,2),hash(app));
  let maintain=true,invalid=false,inspected=0;
  const inv=createPagedMediaInventory({rootDir:root,applicationId:app,listPage:({applicationId,after,limit})=>{assert.equal(applicationId,app);return invalid?[ids[0],ids[0]]:ids.filter(x=>after===null||x>after).slice(0,limit);},inspect:()=>{inspected++;return {status:'verified',verified:true,usesKey:true};},authorize:()=>true,canMaintain:()=>maintain});
  try{
    await mkdir(dir,{recursive:true});
    await writeFile(join(dir,hash(ids[0])+'.json'),'{}');
    await writeFile(join(dir,hash('orphan')+'.json'),'{}');
    await writeFile(join(dir,'.tmp-'+'a'.repeat(32)),'{}');
    await symlink('/nonexistent',join(dir,'link'));
    let after=null,total=0,matched=0,missing=0,pages=0;
    do{
      const p=await inv.metadataPage({keyId:'old',after,limit:200});
      total+=p.counts.metadata;matched+=p.counts.matched;missing+=p.counts.missing;pages++;
      after=p.nextAfter;if(p.done)break;
    }while(after!==null&&pages<20);
    assert.deepEqual([total,matched,missing,pages,inspected],[2005,1,2004,11,1]);
    assert.deepEqual(await inv.filesystemSummary({keyId:'old'}),{counts:{files:2,temporary:1,unexpected:1},retirementAuthorized:false});
    invalid=true;await assert.rejects(inv.metadataPage({keyId:'old'}),/Invalid metadata page/);
    maintain=false;await assert.rejects(inv.filesystemSummary({keyId:'old'}),/denied/);
  }finally{await rm(root,{recursive:true,force:true});}
});
