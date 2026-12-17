import test from 'node:test';
import assert from 'node:assert/strict';
import {createBackupChunkCodec,MAX_BACKUP_PLAINTEXT_BYTES} from '../packages/backup-core/encrypted-chunks.js';
import {createKeyProvider} from '../packages/security-core/key-provider.js';
const keys={old:Buffer.alloc(32,1),next:Buffer.alloc(32,2)};
const codec=activeKeyId=>createBackupChunkCodec({keyProvider:createKeyProvider({activeKeyId,resolveKey:id=>keys[id]})});
const c={applicationId:'app',environment:'test',backupId:'a'.repeat(64),streamId:'b'.repeat(64),index:0};
test('encrypted chunks authenticate context, bytes and key ID',()=>{
  const old=codec('old'),next=codec('next'),plain=Buffer.from('synthetic backup fixture');
  const bytes=old.encrypt({...c,bytes:plain});
  assert.equal(bytes.subarray(0,4).toString(),'SBK1');
  assert.notDeepEqual(bytes,old.encrypt({...c,bytes:plain}));
  assert.deepEqual(next.decrypt({...c,bytes,expectedKeyId:'old'}),plain);
  for(const scope of [{applicationId:'other'},{environment:'prod'},{backupId:'c'.repeat(64)},{streamId:'d'.repeat(64)},{index:1}]){
    assert.throws(()=>next.decrypt({...c,...scope,bytes}),/authentication/);
  }
  assert.throws(()=>next.decrypt({...c,bytes,expectedKeyId:'next'}),/Invalid encrypted/);
  for(const i of [8,12,24,bytes.length-1]){
    const bad=Buffer.from(bytes);bad[i]^=1;assert.throws(()=>next.decrypt({...c,bytes:bad}));
  }
  assert.throws(()=>next.decrypt({...c,bytes:bytes.subarray(0,-1)}));
  assert.equal(keys.old[0],1);assert.equal(keys.next[0],2);
});
test('chunk format fits storage contract at maximum key ID and payload',()=>{
  const keyId='k'.repeat(128),codec=createBackupChunkCodec({keyProvider:createKeyProvider({activeKeyId:keyId,resolveKey:()=>Buffer.alloc(32,3)})});
  const plain=Buffer.alloc(MAX_BACKUP_PLAINTEXT_BYTES,4),bytes=codec.encrypt({...c,bytes:plain});
  assert.equal(bytes.length,4*1024*1024);assert.deepEqual(codec.decrypt({...c,bytes}),plain);
  assert.throws(()=>codec.encrypt({...c,bytes:Buffer.alloc(0)}),/size/);
  assert.throws(()=>codec.encrypt({...c,bytes:Buffer.alloc(MAX_BACKUP_PLAINTEXT_BYTES+1)}),/size/);
});
