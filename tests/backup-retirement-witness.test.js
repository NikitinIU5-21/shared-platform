import test from 'node:test';
import assert from 'node:assert/strict';
import {createBackupRetirementWitness,createIndependentBackupRecoveryGuard} from '../packages/backup-core/retirement-witness.js';
import {createS3RetirementStore} from '../packages/backup-core/s3-retirement-store.js';

const c={applicationId:'app',environment:'test',backupId:'a'.repeat(64),manifestId:'b'.repeat(64)};
const key=Buffer.alloc(32,8);
function fixture(){
  class PutObjectCommand{constructor(input){this.input=input;}}
  class GetObjectCommand{constructor(input){this.input=input;}}
  const objects=new Map();
  let offline=false,ambiguous=false;
  const client={async send(command,{abortSignal}){
    assert.ok(abortSignal instanceof AbortSignal);
    if(offline)throw Error('offline');
    const v=command.input;
    if(command instanceof PutObjectCommand){
      assert.equal(v.IfNoneMatch,'*');assert.equal(v.ContentLength,68);
      if(objects.has(v.Key))throw {$metadata:{httpStatusCode:412}};
      objects.set(v.Key,Buffer.from(v.Body));return {};
    }
    const bytes=objects.get(v.Key);
    if(!bytes)throw {name:ambiguous?'NotFound':'NoSuchKey',$metadata:{httpStatusCode:404}};
    return {ContentLength:bytes.length,Body:(async function*(){yield bytes;})()};
  }};
  return {objects,offline:v=>{offline=v;},ambiguous:v=>{ambiguous=v;},
    store:()=>createS3RetirementStore({client,PutObjectCommand,GetObjectCommand,bucket:'test-bucket',authorize:()=>true})};
}
test('permanent independent markers, partial replication, exact retry and scope isolation',async()=>{
  const a=fixture(),b=fixture();
  const witness=()=>createBackupRetirementWitness({stores:{a:a.store(),b:b.store()},key,authorize:()=>true});
  assert.equal((await witness().inspect(c)).status,'absent');
  b.offline(true);assert.equal((await witness().inspect(c)).status,'unknown');
  const first=await witness().record(c);
  assert.equal(first.allVerified,false);
  assert.equal((await witness().inspect(c)).status,'marked');
  b.offline(false);
  assert.equal((await witness().record(c)).allVerified,true);
  assert.deepEqual([...a.objects.values()][0],[...b.objects.values()][0]);
  assert.equal((await witness().record({...c,manifestId:'d'.repeat(64)})).allVerified,false);
  assert.equal((await witness().inspect({...c,environment:'other'})).status,'absent');
  b.ambiguous(true);
  assert.equal((await witness().inspect({...c,environment:'other'})).status,'unknown');
  const [name,bytes]=[...a.objects][0];
  const corrupt=Buffer.from(bytes);corrupt[67]^=1;a.objects.set(name,corrupt);
  assert.equal((await witness().inspect(c)).results[0].status,'unknown');
  assert.equal((await witness().inspect(c)).status,'marked');
  b.offline(true);assert.equal((await witness().inspect(c)).status,'unknown');
  assert.throws(()=>createBackupRetirementWitness({stores:{a:a.store()},key,authorize:()=>true}),/Invalid/);
});
test('independent guard requires coverage, complete absence and a continuous exclusive barrier',async()=>{
  const a=fixture(),b=fixture(),witness=createBackupRetirementWitness({stores:{a:a.store(),b:b.store()},key,authorize:()=>true});
  let covered=false,active=true,called=0;
  const guard=createIndependentBackupRecoveryGuard({witness,authorize:()=>true,assertCoverage:()=>covered,
    withMaintenanceBarrier:async(c,fn)=>fn(async()=>{if(!active)throw Error('barrier lost');})});
  const work=async assertActive=>{called++;await assertActive();return 'staged';};
  await assert.rejects(guard(c,work),/coverage/);assert.equal(called,0);
  covered=true;b.offline(true);await assert.rejects(guard(c,work),/unknown/);assert.equal(called,0);
  b.offline(false);assert.equal(await guard(c,work),'staged');
  await assert.rejects(guard(c,async check=>{active=false;await check();}),/barrier lost/);
  active=true;
  await assert.rejects(guard(c,async()=>{await witness.record(c);}),/marked/);
  await assert.rejects(guard(c,work),/marked/);
});
