import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {encryptBytes,decryptBytes} from '../packages/security-core/index.js';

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
