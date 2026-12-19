import test from 'node:test';
import assert from 'node:assert/strict';
import {createControlKeyProvider} from '../packages/backup-core/control-key-provider.js';
const scope={applicationId:'synthetic',environment:'test',purpose:'backup-control-catalog-v1'};
test('rotation preserves old decrypt-only key and erases transferred buffers',()=>{
 let version=1,last;
 const row=(v,state)=>({...scope,keyId:'control',version:v,state,key:last=Buffer.alloc(32,v)});
 const p=createControlKeyProvider({active:()=>row(version,'active'),resolve:(_,id,v)=>row(v,v===version?'active':'decrypt-only')});
 assert.equal(p.active(scope).version,1);
 assert.ok(last.equals(Buffer.alloc(32)));
 version=2;
 assert.equal(p.active(scope).version,2);
 assert.deepEqual(p.resolve(scope,'control',1).key,Buffer.alloc(32,1));
 assert.ok(last.equals(Buffer.alloc(32)));
 assert.throws(()=>p.resolve(scope,'other',1));
 assert.throws(()=>p.active({...scope,environment:'other'}));
});
test('rejects revoked, malformed and decrypt-only encryption keys',()=>{
 for(const patch of [{state:'revoked'},{state:'decrypt-only'},{version:0},{keyId:'bad/id'},{key:Buffer.alloc(31)}]){
  const p=createControlKeyProvider({active:()=>({...scope,keyId:'control',version:1,state:'active',key:Buffer.alloc(32),...patch}),resolve:()=>null});
  assert.throws(()=>p.active(scope));
  assert.throws(()=>p.resolve(scope,'control',1));
 }
});
