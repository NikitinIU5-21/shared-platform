import test from 'node:test';
import assert from 'node:assert/strict';
import {createControlKeyProvider} from '../packages/backup-core/control-key-provider.js';
import {createControlKeyEnvelope} from '../packages/backup-core/control-key-envelope.js';
test('versioned envelope authenticates header and scope across rotation',()=>{
 const scope={applicationId:'synthetic',environment:'test',purpose:'backup-control-catalog-v1',snapshotId:'a'.repeat(64),generation:1};
 let version=1,revoked=false;
 const row=v=>({...scope,keyId:'control',version:v,state:v===version?'active':revoked?'revoked':'decrypt-only',key:Buffer.alloc(32,v)});
 const provider=createControlKeyProvider({active:()=>row(version),resolve:(_,id,v)=>row(v)});
 const cipher=createControlKeyEnvelope({provider}),plain=Buffer.from('synthetic snapshot');
 const old=cipher.encrypt({...scope,bytes:plain});
 version=2;
 const next=cipher.encrypt({...scope,bytes:plain});
 assert.deepEqual(cipher.decrypt({...scope,bytes:old}),plain);
 assert.deepEqual(cipher.decrypt({...scope,bytes:next}),plain);
 for(const offset of [0,12,13,20,32,old.length-1]){
  const bytes=Buffer.from(old);bytes[offset]^=1;
  assert.throws(()=>cipher.decrypt({...scope,bytes}));
 }
 assert.throws(()=>cipher.decrypt({...scope,generation:2,bytes:old}));
 assert.throws(()=>cipher.decrypt({...scope,environment:'other',bytes:old}));
 revoked=true;
 assert.throws(()=>cipher.decrypt({...scope,bytes:old}));
 assert.deepEqual(cipher.decrypt({...scope,bytes:next}),plain);
});
