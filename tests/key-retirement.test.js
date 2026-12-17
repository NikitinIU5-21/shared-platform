import test from 'node:test';
import assert from 'node:assert/strict';
import {createKeyRetirementPreflight} from '../packages/security-core/key-retirement.js';
const scope={applicationId:'app',environment:'staging',purpose:'envelope',keyId:'old',actor:'admin'};
const complete={inventoryComplete:true,inactiveInAllRuntimes:true,liveReferencesAbsent:true,rotationAndReplayComplete:true,backupsRecoverableWithoutKey:true,maintenanceFenceActive:true};
test('retirement advisory fails closed for every absent or nonboolean check',async()=>{
  for(const key of Object.keys(complete)){
    for(const value of [undefined,false,1,'true']){
      const assess=createKeyRetirementPreflight({authorize:()=>true,inspect:()=>({...complete,[key]:value})});
      assert.deepEqual(await assess(scope),{ready:false,blockers:[key]});
    }
  }
});
test('retirement advisory scope, authorization and unavailable evidence',async()=>{
  let inspected=0;
  const assess=createKeyRetirementPreflight({authorize:(s,a)=>s.applicationId==='app'&&a==='admin',inspect:s=>{inspected++;assert.deepEqual(s,{applicationId:'app',environment:'staging',purpose:'envelope',keyId:'old'});return complete;}});
  await assert.rejects(assess({...scope,applicationId:'other'}),/denied/);
  await assert.rejects(assess({...scope,keyId:''}),/Invalid/);
  assert.equal(inspected,0);
  assert.deepEqual(await assess(scope),{ready:true,blockers:[]});
  const failed=createKeyRetirementPreflight({authorize:()=>true,inspect:()=>{throw new Error('private data');}});
  assert.deepEqual(await failed(scope),{ready:false,blockers:['evidenceUnavailable']});
});
