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

test('malformed BCK2 never resolves a key or falls back to legacy',()=>{
 let calls=0;
 const c={applicationId:'synthetic',environment:'test',purpose:'backup-control-catalog-v1',snapshotId:'a'.repeat(64),generation:1};
 const provider=createControlKeyProvider({active:()=>({...c,keyId:'k',version:1,state:'active',key:Buffer.alloc(32,7)}),resolve:()=>{calls++;return null;}});
 const cipher=createControlKeyEnvelope({provider});
 const valid=cipher.encrypt({...c,bytes:Buffer.from('x')});
 const invalid=[Buffer.alloc(64),valid.subarray(0,42)];
 for(const n of [0,65,255]){const b=Buffer.from(valid);b[4]=n;invalid.push(b);}
 for(const v of [0n,9007199254740992n]){const b=Buffer.from(valid);b.writeBigUInt64BE(v,5);invalid.push(b);}
 const badId=Buffer.from(valid);badId[13]=255;invalid.push(badId);
 for(const bytes of invalid)assert.throws(()=>cipher.decrypt({...c,bytes}));
 assert.equal(calls,0);
 assert.throws(()=>cipher.decrypt({...c,bytes:valid}));
 assert.equal(calls,1);
});
