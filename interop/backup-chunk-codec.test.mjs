import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createBackupChunkCodec} from '../packages/backup-core/encrypted-chunks.js';
import {createKeyProvider} from '../packages/security-core/key-provider.js';
const codec=createBackupChunkCodec({keyProvider:createKeyProvider({activeKeyId:'old',resolveKey:id=>id==='old'?Buffer.alloc(32,1):id==='next'?Buffer.alloc(32,2):null})});
const c={applicationId:'app/"\\test',environment:'test',backupId:'a'.repeat(64),streamId:'b'.repeat(64),index:4294967295};
function php(action,context,bytes,activeKeyId='next'){
  return spawnSync('php',['php/backup-core/tests/chunk-codec-bridge.php'],{input:JSON.stringify({action,context,activeKeyId,bytes:bytes.toString('base64')}),encoding:'utf8',timeout:10000});
}
test('PHP and Node authenticate the same binary backup format',()=>{
  const plain=Buffer.from([0,255,1,42,128,10]);
  const encrypted=codec.encrypt({...c,bytes:plain});
  let r=php('decrypt',{...c,expectedKeyId:'old'},encrypted);
  assert.equal(r.status,0,r.stderr);assert.deepEqual(Buffer.from(r.stdout,'base64'),plain);
  r=php('encrypt',c,plain);assert.equal(r.status,0,r.stderr);
  const bytes=Buffer.from(r.stdout,'base64');
  assert.deepEqual(codec.decrypt({...c,bytes,expectedKeyId:'next'}),plain);
  assert.notEqual(php('decrypt',{...c,index:0},encrypted).status,0);
  assert.notEqual(php('decrypt',{...c,expectedKeyId:'next'},encrypted).status,0);
  const bad=Buffer.from(encrypted);bad[bad.length-1]^=1;
  assert.notEqual(php('decrypt',c,bad).status,0);
  assert.notEqual(php('decrypt',c,encrypted.subarray(0,-1)).status,0);
});
