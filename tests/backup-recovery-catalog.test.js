import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,realpathSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createFilesystemPassportStore} from '../packages/backup-core/passport-store.js';
import {createS3PassportStore} from '../packages/backup-core/s3-passport-store.js';
import {createIndependentRecoveryCatalog} from '../packages/backup-core/recovery-catalog.js';
import {createPassportDistributor} from '../packages/backup-core/passport-distribution.js';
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
function fixture(){
  class PutObjectCommand{constructor(input){this.input=input;}}
  class GetObjectCommand{constructor(input){this.input=input;}}
  class ListObjectsV2Command{constructor(input){this.input=input;}}
  const objects=new Map();
  let offline=false, malformed=false, badLength=false, shortPage=false;
  const client={async send(command,{abortSignal}){
    assert.ok(abortSignal instanceof AbortSignal);
    if(offline)throw Error('offline');
    const v=command.input;
    assert.equal(v.Bucket,'test-bucket');
    if(command instanceof PutObjectCommand){
      assert.equal(v.IfNoneMatch,'*');assert.equal(v.ContentLength,v.Body.length);
      if(objects.has(v.Key))throw {$metadata:{httpStatusCode:412}};
      objects.set(v.Key,Buffer.from(v.Body));return {};
    }
    if(command instanceof GetObjectCommand){
      const bytes=objects.get(v.Key);if(!bytes)throw Error('missing');
      return {ContentLength:badLength?16385:bytes.length,Body:(async function*(){yield bytes;})()};
    }
    assert.ok(command instanceof ListObjectsV2Command);
    const keys=[...objects.keys()].filter(k=>k.startsWith(v.Prefix)&&(!v.StartAfter||k>v.StartAfter)).sort();
    const page=keys.slice(0,shortPage?1:v.MaxKeys);
    return {Contents:page.map(Key=>({Key:malformed?'unrelated':Key})),KeyCount:page.length,IsTruncated:keys.length>page.length};
  }};
  let allowed=true;
  const store=()=>createS3PassportStore({client,PutObjectCommand,GetObjectCommand,ListObjectsV2Command,bucket:'test-bucket',authorize:()=>allowed});
  return {store,objects,offline:v=>{offline=v;},malformed:v=>{malformed=v;},badLength:v=>{badLength=v;},shortPage:v=>{shortPage=v;},allow:v=>{allowed=v;}};
}
test('independent catalog survives loss of control data, merges pages and rejects conflicting passports',async()=>{
  const rootDir=mkdtempSync(join(realpathSync(tmpdir()),'recovery-catalog-'));
  try{
    const local=()=>createFilesystemPassportStore({rootDir,authorize:()=>true}),f=fixture(),remote=f.store();
    const bytes=await seal(c),distribute=createPassportDistributor({stores:{local:local(),remote},passport,authorize:()=>true});
    assert.equal((await distribute.publish({...c,bytes,targets:['local','remote']})).allVerified,true);
    const b={...c,backupId:'b'.repeat(64)},d={...c,backupId:'d'.repeat(64)},e={...c,backupId:'e'.repeat(64)};
    await local().put({...d,bytes:await seal(d)});
    await remote.put({...b,bytes:await seal(b)});
    await remote.put({...e,bytes:await seal(e)});
    await remote.put({...c,applicationId:'other',bytes:await seal({...c,applicationId:'other'})});
    // Fresh objects contain no producer, SQL catalog, job or source state.
    let allowed=true;
    const catalog=()=>createIndependentRecoveryCatalog({stores:{local:local(),remote:f.store()},passport,authorize:()=>allowed});
    const fresh=catalog(),page=await fresh.list({...c,limit:2});
    assert.deepEqual(page.backupIds,[c.backupId,b.backupId]);
    assert.deepEqual((await fresh.list({...c,after:page.nextAfter,limit:2})).backupIds,[d.backupId,e.backupId]);
    f.shortPage(true);
    let cursor=null;const seen=[];
    do{const p=await fresh.list({...c,after:cursor,limit:10});seen.push(...p.backupIds);cursor=p.nextAfter;}while(cursor!==null);
    assert.deepEqual(seen,[c.backupId,b.backupId,d.backupId,e.backupId]);
    const good=await fresh.inspect(c);
    assert.equal(good.status,'authenticated');assert.deepEqual(good.passportBytes,bytes);
    assert.equal(good.eligibility,'unknown');assert.equal(good.restoreVerified,false);
    f.offline(true);await assert.rejects(fresh.list(c),/offline/);
    const partial=await fresh.inspect(c);assert.equal(partial.status,'authenticated');assert.equal(partial.results[1].status,'unavailable');
    const surviving=createIndependentRecoveryCatalog({stores:{local:local()},passport,authorize:()=>true});
    assert.deepEqual((await surviving.list(c)).backupIds,[c.backupId,d.backupId]);
    f.offline(false);
    const key=[...f.objects.keys()].find(k=>f.objects.get(k).equals(bytes));
    const corrupt=Buffer.from(bytes);corrupt[corrupt.length-1]^=1;f.objects.set(key,corrupt);
    assert.equal((await fresh.inspect(c)).results[1].status,'unverified');
    f.objects.set(key,await seal(c));const conflict=await fresh.inspect(c);
    assert.equal(conflict.status,'conflict');assert.equal(conflict.passportBytes,undefined);
    assert.equal((await fresh.inspect({...c,backupId:'f'.repeat(64)})).status,'unavailable');
    f.malformed(true);await assert.rejects(fresh.list(c),/Invalid/);
    allowed=false;await assert.rejects(fresh.inspect(c),/denied/);await assert.rejects(fresh.list(c),/denied/);
  }finally{rmSync(rootDir,{recursive:true,force:true});}
});
test('S3 passport store enforces immutable bytes, scoped bounds and authorization',async()=>{
  const f=fixture(),store=f.store(),bytes=await seal(c);
  assert.equal(await store.put({...c,bytes}),'stored');
  assert.equal(await store.put({...c,bytes}),'exists');
  assert.deepEqual(await store.get(c),bytes);
  await assert.rejects(store.put({...c,bytes:await seal(c)}),/conflict/);
  assert.deepEqual((await store.list(c)).backupIds,[c.backupId]);
  assert.deepEqual((await store.list({...c,environment:'other'})).backupIds,[]);
  await assert.rejects(store.get({...c,environment:'other'}),/unavailable/);
  f.badLength(true);await assert.rejects(store.get(c),/unavailable/);f.badLength(false);
  f.allow(false);await assert.rejects(store.get(c),/denied/);await assert.rejects(store.put({...c,bytes}),/denied/);
});
