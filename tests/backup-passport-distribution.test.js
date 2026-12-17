import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,realpathSync,chmodSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createPassportDistributor} from '../packages/backup-core/passport-distribution.js';
import {createFilesystemPassportStore} from '../packages/backup-core/passport-store.js';
import {createBackupRecoveryPassport} from '../packages/backup-core/recovery-passport.js';
import {createBackupManifestCodec} from '../packages/backup-core/manifest.js';
import {createBackupChunkCodec} from '../packages/backup-core/encrypted-chunks.js';
import {createKeyProvider} from '../packages/security-core/key-provider.js';
const codec=(id,n)=>createBackupChunkCodec({keyProvider:createKeyProvider({activeKeyId:id,resolveKey:k=>k===id?Buffer.alloc(32,n):null})});
const manifestCodec=createBackupManifestCodec({chunkCodec:codec('backup',5)});
const passport=createBackupRecoveryPassport({recoveryCodec:codec('recovery',9),manifestCodec,authorize:()=>true});
const c={applicationId:'app',environment:'test',backupId:'a'.repeat(64)};
async function seal(){
  const m=manifestCodec.seal({...c,streams:[{streamId:'b'.repeat(64),kind:'files',chunks:[]}]});
  return passport.seal({...c,record:{state:'recorded',targets:['disk'],pin:{reference:m.reference,bytes:m.bytes,eligibleTargets:['disk']},result:{reference:m.reference,chunkCount:0,totalBytes:0,results:[{target:'disk',status:'verified'}],completeTargets:['disk'],allVerified:true}}});
}
test('independent real roots, failure isolation and exact ciphertext retry',async()=>{
  const roots=Array.from({length:2},()=>mkdtempSync(join(realpathSync(tmpdir()),'passport-replica-')));
  try{
    roots.forEach(r=>chmodSync(r,0o700));
    const [one,two]=roots.map(rootDir=>createFilesystemPassportStore({rootDir,authorize:()=>true}));
    let offline=true;
    const stores={one,two:{put(v){if(offline)throw Error('private failure');return two.put(v);},get:v=>two.get(v)}};
    const distributor=createPassportDistributor({stores,passport,authorize:()=>true}),bytes=await seal();
    const first=await distributor.publish({...c,bytes,targets:['two','one']});
    assert.deepEqual(first.verifiedTargets,['one']);assert.equal(first.allVerified,false);assert.equal(first.restoreVerified,false);
    assert.deepEqual(await one.get(c),bytes);
    offline=false;
    const second=await distributor.publish({...c,bytes,targets:['two','one']});
    assert.equal(second.digest,first.digest);assert.equal(second.allVerified,true);
    assert.deepEqual(await two.get(c),bytes);
    const bad=Buffer.from(bytes);bad[bad.length-1]^=1;
    await assert.rejects(distributor.publish({...c,bytes:bad,targets:['one']}),/authentication/);
    await assert.rejects(distributor.publish({...c,environment:'other',bytes,targets:['one']}),/authentication/);
    await assert.rejects(distributor.publish({...c,bytes,targets:['one','one']}),/Invalid/);
    const conflict=await distributor.publish({...c,bytes:await seal(),targets:['one']});
    assert.equal(conflict.results[0].status,'unavailable');assert.deepEqual(await one.get(c),bytes);
  }finally{roots.forEach(r=>rmSync(r,{recursive:true,force:true}));}
});
test('readback corruption and per-target denial do not become verified',async()=>{
  const bytes=await seal();let writes=0;
  const store={put(){writes++;return 'stored';},get(){return Buffer.alloc(bytes.length);}};
  const distributor=createPassportDistributor({stores:{bad:store,denied:store},passport,authorize:v=>v.target!=='denied'});
  const result=await distributor.publish({...c,bytes,targets:['bad','denied']});
  assert.deepEqual(result.results,[{target:'bad',status:'unverified'},{target:'denied',status:'denied'}]);
  assert.equal(writes,1);assert.equal(result.allVerified,false);
});
