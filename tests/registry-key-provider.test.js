import test from 'node:test';
import assert from 'node:assert/strict';
import {createRegistryKeyProvider} from '../packages/security-core/registry-key-provider.js';
test('registry provider pins active ID, scope and revision and denies staged keys',async()=>{
  const scope={applicationId:'app',environment:'test',purpose:'media'};
  const registry=[{keyId:'old',state:'decrypt_only'},{keyId:'next',state:'staged'},{keyId:'live',state:'active'},{keyId:'pending',state:'retirement_pending'},{keyId:'retired',state:'retired'}];
  let rev=4,allow=true,flip=false;const calls=[];
  const cfg={scope,store:{read:async s=>{assert.deepEqual(s,scope);return {revision:4,registry};}},expectedActiveKeyId:'live',
    resolveKey:s=>{calls.push(s);if(flip)allow=false;return Buffer.alloc(32,7);},
    allowRevision:s=>allow&&s.revision===rev&&s.activeKeyId==='live'};
  const p=await createRegistryKeyProvider(cfg);
  assert.equal(p.getActiveKey().keyId,'live');
  assert.equal(p.getKey('old').length,32);assert.equal(p.getKey('pending').length,32);
  const n=calls.length;
  assert.throws(()=>p.getKey('next'),/unavailable/);assert.throws(()=>p.getKey('missing'),/unavailable/);assert.throws(()=>p.getKey('retired'),/unavailable/);
  assert.equal(calls.length,n);assert.deepEqual(calls.at(-1),{...scope,keyId:'pending'});
  rev=5;assert.throws(()=>p.getActiveKey(),/unavailable/);rev=4;
  flip=true;assert.throws(()=>p.getKey('old'),/unavailable/);flip=false;allow=true;
  await assert.rejects(createRegistryKeyProvider({...cfg,expectedActiveKeyId:'old'}),/mismatch/);
  await assert.rejects(createRegistryKeyProvider({...cfg,allowRevision:async()=>true}),/unavailable/);
  await assert.rejects(createRegistryKeyProvider({...cfg,store:{read:()=>({revision:4,registry:[...registry,{keyId:'second',state:'active'}]})}}),/Multiple active/);
});
