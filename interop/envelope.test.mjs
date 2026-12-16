import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {encryptBytes,decryptBytes} from '../packages/security-core/index.js';
import {createKeyProvider} from '../packages/security-core/key-provider.js';
import {rotateEnvelope} from '../packages/security-core/rotation.js';

const key = randomBytes(32);
const opts = {key,keyId:'test-key',context:{applicationId:'demo',ownerId:'owner',objectId:'obj/"1'}};
const bridge = fileURLToPath(new URL('../php/security-core/tests/bridge.php',import.meta.url));
function call(payload,fail=false) {
    const input = JSON.stringify({...opts,key:key.toString('base64'),...payload});
    const p = spawnSync('php',[bridge],{input,encoding:'utf8'});
    assert.ifError(p.error);
    if (fail) { assert.equal(p.status,1); return; }
    assert.equal(p.status,0,p.stderr);
    return JSON.parse(p.stdout);
}
test('PHP reads Node envelopes and Node reads PHP envelopes',()=>{
    for (const bytes of [Buffer.alloc(0),Buffer.from([0,255,1,128]),Buffer.from('Синтетические данные')]) {
        assert.equal(call({operation:'decrypt',envelope:encryptBytes(bytes,opts)}),bytes.toString('base64'));
        const a = call({operation:'encrypt',bytes:bytes.toString('base64')});
        const b = call({operation:'encrypt',bytes:bytes.toString('base64')});
        assert.deepEqual(decryptBytes(a,opts),bytes);
        assert.notEqual(a.iv,b.iv);
    }
});
test('PHP rejects tampering, invalid tag, wrong key and different owner',()=>{
    const envelope = encryptBytes(Buffer.from('test'),opts);
    const cases = [
      {envelope:{...envelope,data:'AAAAAA=='}},
      {envelope:{...envelope,tag:'AA=='}},
      {key:randomBytes(32).toString('base64')},
      {context:{...opts.context,ownerId:'other'}},
      {keyId:'other'},
      {envelope:{...envelope,version:2}}
    ];
    for (const changes of cases) call({operation:'decrypt',envelope,...changes},true);
});

test('Node and PHP rotate envelopes using the same key-provider contract',()=>{
    const oldKey=randomBytes(32),newKey=randomBytes(32),plain=Buffer.from('cross-language key rotation');
    const oldEnvelope=encryptBytes(plain,{key:oldKey,keyId:'key-v1',context:opts.context});
    const php=call({operation:'rotate',envelope:oldEnvelope,activeKeyId:'key-v2',
      keys:{'key-v1':oldKey.toString('base64'),'key-v2':newKey.toString('base64')}});
    assert.equal(php.rotated,true);
    assert.equal(php.envelope.keyId,'key-v2');
    assert.deepEqual(decryptBytes(php.envelope,{key:newKey,keyId:'key-v2',context:opts.context}),plain);
    const node=rotateEnvelope(oldEnvelope,{keyProvider:createKeyProvider({
      activeKeyId:'key-v2',resolveKey:id=>({'key-v1':oldKey,'key-v2':newKey})[id]
    }),context:opts.context});
    assert.equal(node.rotated,true);
    assert.deepEqual(decryptBytes(node.envelope,{key:newKey,keyId:'key-v2',context:opts.context}),plain);
});
test('Node and PHP enforce the same ASCII key ID and associated-data rules',()=>{
    assert.throws(()=>encryptBytes(Buffer.from('x'),{key,keyId:'bad key',context:opts.context}));
    assert.throws(()=>encryptBytes(Buffer.from('x'),{key,keyId:'test-key',context:{...opts.context,ownerId:'пользователь'}}));
    call({operation:'encrypt',keyId:'bad key'},true);
    call({operation:'encrypt',context:{...opts.context,ownerId:'пользователь'}},true);
    call({operation:'encrypt',context:{...opts.context,ownerId:'bad'+String.fromCharCode(10)+'value'}},true);
});
