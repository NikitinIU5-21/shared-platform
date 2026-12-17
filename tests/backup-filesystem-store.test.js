import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,chmodSync,rmSync,readdirSync,lstatSync,writeFileSync,symlinkSync,linkSync,realpathSync,renameSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {createFilesystemBackupStorage} from '../packages/backup-core/filesystem-store.js';
import {createBackupStorageRouter} from '../packages/backup-core/index.js';
const hash=v=>createHash('sha256').update(v).digest('hex');
test('real filesystem: private immutable objects, idempotent retry, application isolation and corruption detection',async()=>{
  const root=mkdtempSync(join(realpathSync(tmpdir()),'backup-store-'));chmodSync(root,0o700);
  try{
    const store=createFilesystemBackupStorage({rootDir:root});
    const bytes=Buffer.from('opaque synthetic ciphertext'),c={applicationId:'app',environment:'test',backupId:'a'.repeat(64),bytes,size:bytes.length,objectId:hash(bytes)};
    assert.equal(store.put(c),'stored');assert.equal(store.put(c),'exists');
    assert.deepEqual(store.get({...c,maxBytes:c.size}),bytes);
    const files=readdirSync(root);assert.equal(files.length,1);const path=join(root,files[0]);
    assert.equal(lstatSync(path).mode&0o777,0o400);
    assert.throws(()=>store.get({...c,applicationId:'other',maxBytes:c.size}),/unavailable/);
    assert.throws(()=>store.get({...c,maxBytes:1}),/bound/);
    assert.throws(()=>store.put({...c,bytes:Buffer.alloc(c.size)}),/bytes/);
    const router=createBackupStorageRouter({targets:{disk:store},authorize:()=>true});
    assert.equal((await router.publish({...c,targets:['disk']})).allVerified,true);
    chmodSync(path,0o600);writeFileSync(path,Buffer.alloc(c.size));chmodSync(path,0o400);
    assert.throws(()=>store.get({...c,maxBytes:c.size}),/unavailable/);
    assert.throws(()=>store.put(c),/write failed/);
    assert.equal(readdirSync(root).length,1);
  }finally{rmSync(root,{recursive:true,force:true});}
});
test('reject symlink, hard link and substituted root',()=>{
  const base=mkdtempSync(join(realpathSync(tmpdir()),'backup-safety-'));const root=join(base,'root');
  mkdirSync(root,{mode:0o700});
  try{
    const store=createFilesystemBackupStorage({rootDir:root}),bytes=Buffer.from('test'),c={applicationId:'app',environment:'test',backupId:'b'.repeat(64),objectId:hash(bytes),size:bytes.length,bytes,maxBytes:bytes.length};
    const name=hash(JSON.stringify([c.applicationId,c.environment,c.backupId,c.objectId]))+'.chunk';
    const outside=join(base,'outside');writeFileSync(outside,bytes,{mode:0o400});
    symlinkSync(outside,join(root,name));assert.throws(()=>store.get(c),/unavailable/);assert.throws(()=>store.put(c),/write failed/);
    rmSync(join(root,name));linkSync(outside,join(root,name));assert.throws(()=>store.get(c),/unavailable/);assert.throws(()=>store.put(c),/write failed/);
    chmodSync(root,0o755);assert.throws(()=>createFilesystemBackupStorage({rootDir:root}),/Unsafe/);chmodSync(root,0o700);
    renameSync(root,join(base,'old'));mkdirSync(root,{mode:0o700});assert.throws(()=>store.put(c),/write failed/);
  }finally{rmSync(base,{recursive:true,force:true});}
});
