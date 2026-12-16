import {test} from 'node:test';
import assert from 'node:assert/strict';
import {encryptBytes,decryptBytes} from '@nikitiniu5-21/security-core';
import {createKeyProvider} from '@nikitiniu5-21/security-core/key-provider';
import {rotateEnvelope} from '@nikitiniu5-21/security-core/rotation';

const context={applicationId:'demo-app',ownerId:'account-42',objectId:'profile'};
const oldKey=Buffer.alloc(32,0x11),newKey=Buffer.alloc(32,0x22);
const keys=new Map([['key-v1',oldKey],['key-v2',newKey]]);
const provider=()=>createKeyProvider({activeKeyId:'key-v2',resolveKey:id=>keys.get(id)});

test('key provider returns defensive copies and exposes no key material in metadata',()=>{
  const ring=provider(),first=ring.getKey('key-v1');
  first.fill(0);
  assert.deepEqual(ring.getKey('key-v1'),oldKey);
  const active=ring.getActiveKey();
  assert.equal(active.keyId,'key-v2');assert.deepEqual(active.key,newKey);active.key.fill(0);
  assert.equal(JSON.stringify(ring).includes(newKey.toString('hex')),false);
  assert.throws(()=>ring.getKey('unknown'));
  assert.throws(()=>createKeyProvider({activeKeyId:'bad key',resolveKey:()=>oldKey}));
  assert.throws(()=>createKeyProvider({activeKeyId:'missing',resolveKey:()=>null}));
  assert.throws(()=>createKeyProvider({activeKeyId:'bad',resolveKey:()=>Buffer.alloc(16)}));
});

test('envelope rotation decrypts old key and re-encrypts under active key',()=>{
  const plaintext=Buffer.from('synthetic private profile');
  const original=encryptBytes(plaintext,{key:oldKey,keyId:'key-v1',context});
  const snapshot=structuredClone(original);
  const result=rotateEnvelope(original,{keyProvider:provider(),context});
  assert.equal(result.rotated,true);
  assert.equal(result.envelope.keyId,'key-v2');
  assert.deepEqual(decryptBytes(result.envelope,{key:newKey,keyId:'key-v2',context}),plaintext);
  assert.deepEqual(original,snapshot);
  assert.notEqual(result.envelope.iv,original.iv);
});

test('rotation is idempotent for the active key and still authenticates the envelope',()=>{
  const current=encryptBytes(Buffer.from('already rotated'),{key:newKey,keyId:'key-v2',context});
  const result=rotateEnvelope(current,{keyProvider:provider(),context});
  assert.equal(result.rotated,false);
  assert.deepEqual(result.envelope,current);
  assert.throws(()=>rotateEnvelope({...current,tag:Buffer.alloc(16).toString('base64')},{keyProvider:provider(),context}));
});

test('rotation rejects wrong context and unavailable historical keys',()=>{
  const old=encryptBytes(Buffer.from('secret'),{key:oldKey,keyId:'key-v1',context});
  assert.throws(()=>rotateEnvelope(old,{keyProvider:provider(),context:{...context,ownerId:'other'}}));
  const onlyNew=createKeyProvider({activeKeyId:'key-v2',resolveKey:id=>id==='key-v2'?newKey:null});
  assert.throws(()=>rotateEnvelope(old,{keyProvider:onlyNew,context}));
});

test('security envelope IDs and associated-data fields match the portable ASCII contract',()=>{
  assert.throws(()=>encryptBytes(Buffer.from('x'),{key:oldKey,keyId:'key with spaces',context}));
  assert.throws(()=>encryptBytes(Buffer.from('x'),{key:oldKey,keyId:'key-v1',context:{...context,ownerId:'пользователь'}}));
  assert.throws(()=>encryptBytes(Buffer.from('x'),{key:oldKey,keyId:'key-v1',context:{...context,objectId:'bad'+String.fromCharCode(10)+'value'}}));
});
