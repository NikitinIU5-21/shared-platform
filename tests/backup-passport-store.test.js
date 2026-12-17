import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,realpathSync,chmodSync,rmSync,readdirSync,lstatSync,writeFileSync,symlinkSync,renameSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createFilesystemPassportStore} from '../packages/backup-core/passport-store.js';
import {createBackupRecoveryPassport} from '../packages/backup-core/recovery-passport.js';
import {createBackupManifestCodec} from '../packages/backup-core/manifest.js';
import {createBackupChunkCodec} from '../packages/backup-core/encrypted-chunks.js';
import {createKeyProvider} from '../packages/security-core/key-provider.js';
const codec=(id,n)=>createBackupChunkCodec({keyProvider:createKeyProvider({activeKeyId:id,resolveKey:k=>k===id?Buffer.alloc(32,n):null})});
const manifestCodec=createBackupManifestCodec({chunkCodec:codec('backup',5)});
const passport=createBackupRecoveryPassport({recoveryCodec:codec('recovery',9),manifestCodec,authorize:()=>true});
const c={applicationId:'app',environment:'test',backupId:'a'.repeat(64)};
async function seal(c){
  const m=manifestCodec.seal({...c,streams:[{streamId:'b'.repeat(64),kind:'files',chunks:[]}]});
  return passport.seal({...c,record:{state:'recorded',targets:['disk'],pin:{reference:m.reference,bytes:m.bytes,eligibleTargets:['disk']},result:{reference:m.reference,chunkCount:0,totalBytes:0,results:[{target:'disk',status:'verified'}],completeTargets:['disk'],allVerified:true}}});
}
test('independent passport store survives reopen, paginates and isolates scope',async()=>{
  const rootDir=mkdtempSync(join(realpathSync(tmpdir()),'passport-'));chmodSync(rootDir,0o700);
  let allowed=true;const factory=()=>createFilesystemPassportStore({rootDir,authorize:()=>allowed});
  try{
    const store=factory(),bytes=await seal(c);
    assert.equal(await store.put({...c,bytes}),'stored');
    assert.equal(await store.put({...c,bytes}),'exists');
    assert.equal(lstatSync(join(rootDir,readdirSync(rootDir)[0])).mode&0o777,0o400);
    await assert.rejects(store.put({...c,bytes:await seal(c)}),/write failed/);
    const fresh=factory();
    assert.deepEqual(await fresh.get(c),bytes);
    assert.equal((await passport.open({...c,bytes:await fresh.get(c)})).restoreVerified,false);
    const d={...c,backupId:'c'.repeat(64)},e={...c,applicationId:'other'};
    await fresh.put({...d,bytes:await seal(d)});await fresh.put({...e,bytes:await seal(e)});
    const first=await fresh.list({...c,limit:1});
    assert.deepEqual(first,{backupIds:[c.backupId],nextAfter:c.backupId,coverage:'unverified-filenames',restoreVerified:false});
    assert.deepEqual((await fresh.list({...c,after:first.nextAfter,limit:1})).backupIds,[d.backupId]);
    assert.deepEqual((await fresh.list({...c,environment:'other'})).backupIds,[]);
    assert.deepEqual((await fresh.list(e)).backupIds,[e.backupId]);
    await assert.rejects(fresh.get({...c,environment:'other'}),/unavailable/);
    allowed=false;await assert.rejects(fresh.list(c),/denied/);await assert.rejects(fresh.get(c),/denied/);
  }finally{rmSync(rootDir,{recursive:true,force:true});}
});
test('reject unsafe filesystem entries; caller authenticates opaque ciphertext',async()=>{
  const base=mkdtempSync(join(realpathSync(tmpdir()),'passport-safety-')),rootDir=join(base,'root');mkdirSync(rootDir,{mode:0o700});
  try{
    const store=createFilesystemPassportStore({rootDir,authorize:()=>true}),bytes=await seal(c);
    await store.put({...c,bytes});
    const path=join(rootDir,readdirSync(rootDir)[0]);
    const bad=Buffer.from(bytes);bad[bad.length-1]^=1;chmodSync(path,0o600);writeFileSync(path,bad);chmodSync(path,0o400);
    await assert.rejects(passport.open({...c,bytes:await store.get(c)}),/authentication/);
    await assert.rejects(store.put({...c,bytes}),/write failed/);
    const outside=join(base,'outside');writeFileSync(outside,bytes,{mode:0o400});rmSync(path);symlinkSync(outside,path);
    await assert.rejects(store.get(c),/unavailable/);await assert.rejects(store.put({...c,bytes}),/write failed/);
    assert.deepEqual((await store.list(c)).backupIds,[]);
    renameSync(rootDir,join(base,'old'));mkdirSync(rootDir,{mode:0o700});
    await assert.rejects(store.list(c),/Unsafe/);
  }finally{rmSync(base,{recursive:true,force:true});}
});
