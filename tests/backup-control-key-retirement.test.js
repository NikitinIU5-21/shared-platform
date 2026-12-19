import test from 'node:test';
import assert from 'node:assert/strict';
import {assessControlKeyRetirement as assess} from '../packages/backup-core/control-key-retirement.js';
test('retirement assessment fails closed and never authorizes destruction',()=>{
 const scope={applicationId:'synthetic',environment:'test',purpose:'backup-control-catalog-v1'};
 const input={scope,keyId:'control',version:1};
 const inventory={scope,complete:true,dependencies:[]};
 for(const kind of ['snapshot','replica','hold','recovery-passport']){
  const r=assess({...input,inventory:{...inventory,dependencies:[{keyId:'control',version:1,kind}]}});
  assert.equal(r.eligible,false);assert.equal(r.destructionAuthorized,false);
 }
 for(const i of [null,{...inventory,complete:false},{...inventory,scope:{...scope,environment:'other'}},{...inventory,dependencies:[null]},{...inventory,dependencies:[{keyId:'control',version:2,kind:'unknown'}]}]){
  assert.equal(assess({...input,inventory:i}).eligible,false);
 }
 assert.deepEqual(assess({...input,inventory}),{eligible:true,reason:'no-reported-dependencies',destructionAuthorized:false});
 assert.equal(assess({...input,inventory:{...inventory,dependencies:[{keyId:'control',version:2,kind:'snapshot'}]}}).eligible,true);
});
