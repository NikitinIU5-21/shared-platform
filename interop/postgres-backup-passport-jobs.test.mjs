import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import pg from 'pg';
import {createBackupChunkCodec} from '../packages/backup-core/encrypted-chunks.js';
import {createBackupManifestCodec} from '../packages/backup-core/manifest.js';
import {createKeyProvider} from '../packages/security-core/key-provider.js';
import {createPostgresBackupCatalog} from '../packages/backup-core/postgres-catalog.js';
import {createPostgresBackupDeliveryJobs} from '../packages/backup-core/postgres-delivery-jobs.js';
import {createBackupRecoveryPassport} from '../packages/backup-core/recovery-passport.js';
import {createFilesystemPassportStore} from '../packages/backup-core/passport-store.js';
import {createPassportDistributor} from '../packages/backup-core/passport-distribution.js';
import {createPostgresPassportJobs} from '../packages/backup-core/postgres-passport-jobs.js';
import {createPassportDeliveryRunner} from '../packages/backup-core/passport-delivery-runner.js';
import {createPostgresBackupRecoveryGuard} from '../packages/backup-core/postgres-recovery-guard.js';

test('durable passport jobs pin exact ciphertext, checkpoint targets, fence stale leases and retry blocked jobs',async()=>{
  if(!process.env.TEST_PG_URL)throw Error('TEST_PG_URL required');
  const pool=new pg.Pool({connectionString:process.env.TEST_PG_URL});
  const base={applicationId:'passport-'+randomBytes(8).toString('hex'),environment:'test'},c={...base,backupId:'1'.repeat(64)},d={...base,backupId:'2'.repeat(64)},retired={...base,backupId:'3'.repeat(64)};
  let allowed=true,offline=true,seals=0;
  const authorize=v=>allowed&&v.applicationId===base.applicationId;
  const codec=(id,n)=>createBackupChunkCodec({keyProvider:createKeyProvider({activeKeyId:id,resolveKey:k=>k===id?Buffer.alloc(32,n):null})});
  const manifestCodec=createBackupManifestCodec({chunkCodec:codec('data',3)});
  const raw=createBackupRecoveryPassport({recoveryCodec:codec('recovery',9),manifestCodec,authorize});
  const passport={seal(v){seals++;return raw.seal(v);},open:v=>raw.open(v)};
  const catalog=()=>createPostgresBackupCatalog({pool,manifestCodec,authorize});
  const dataJobs=()=>createPostgresBackupDeliveryJobs({pool,catalog:catalog(),authorize});
  const jobs=()=>createPostgresPassportJobs({pool,catalog:catalog(),passport,authorize});
  const roots=await Promise.all([mkdtemp(join(tmpdir(),'passport-job-a-')),mkdtemp(join(tmpdir(),'passport-job-b-'))]);
  const stores=roots.map(rootDir=>createFilesystemPassportStore({rootDir,authorize}));
  const distributor=createPassportDistributor({passport,authorize,stores:{one:stores[0],two:{put(v){if(offline)throw Error('offline');return stores[1].put(v);},get(v){if(offline)throw Error('offline');return stores[1].get(v);}}}});
  const targets=['one','two'];
  const runner=()=>createPassportDeliveryRunner({jobs:jobs(),distributor,authorize,withRecoveryGuard:createPostgresBackupRecoveryGuard({pool,authorize})});
  async function completed(scope){
    // A trusted synthetic, zero-chunk recorded delivery; real dump transfers
    // are tested separately by backup-database-dumps.test.mjs.
    const all=['disk'],m=manifestCodec.seal({...scope,streams:[{streamId:'a'.repeat(64),kind:'files',chunks:[]}]});
    assert.equal(await catalog().reserveId({...scope,targets:all}),true);
    assert.equal(await catalog().pinManifest({...scope,reference:m.reference,bytes:m.bytes,eligibleTargets:all}),true);
    assert.equal(await catalog().recordResult({...scope,result:{reference:m.reference,chunkCount:0,totalBytes:0,results:[{target:'disk',status:'verified'}],completeTargets:all,allVerified:true}}),true);
    await dataJobs().enqueue(scope);
    const lease=await dataJobs().claim(base);
    assert.equal(lease.backupId,scope.backupId);
    assert.equal(await dataJobs().settle({...scope,leaseToken:lease.leaseToken,completed:true}),true);
    return m.reference.objectId;
  }
  async function due(){await pool.query("UPDATE shared_backup_passport_jobs SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE application_id=$1 AND state='pending'",[base.applicationId]);}
  async function expire(){await pool.query("UPDATE shared_backup_passport_jobs SET lease_until=clock_timestamp()-interval '1 second' WHERE application_id=$1 AND state='leased'",[base.applicationId]);}
  try{
    for(const file of ['029_backup_catalog.sql','032_backup_delivery_jobs.sql','034_backup_retention.sql','037_backup_passport_jobs.sql']){
      const sql=await readFile(new URL('../database/postgresql/'+file,import.meta.url),'utf8');
      await pool.query(sql.replace('CREATE TABLE','CREATE TABLE IF NOT EXISTS').replace('CREATE INDEX','CREATE INDEX IF NOT EXISTS'));
    }
    await assert.rejects(jobs().enqueue({...c,targets,mode:'new'}),/Invalid/);
    const manifestId=await completed(c);
    assert.equal((await jobs().enqueueNext({...base,targets,maxAttempts:2,mode:'new'})).status,'queued');
    assert.equal(seals,1);
    assert.equal((await jobs().enqueue({...c,targets,maxAttempts:2,mode:'new'})).status,'exists');assert.equal(seals,1);
    await assert.rejects(jobs().enqueue({...c,targets:['two','one'],maxAttempts:2,mode:'new'}),/Invalid/);
    const metadata=await jobs().read(c);assert.equal(Object.hasOwn(metadata,'bytes'),false);assert.equal(Object.hasOwn(metadata,'leaseToken'),false);
    assert.equal(await jobs().isComplete({...c,manifestId}),false);
    const [a,b]=await Promise.all([jobs().claim(base),jobs().claim(base)]);
    assert.equal([a,b].filter(Boolean).length,1);const stale=a??b;
    assert.equal(stale.target,'one');
    // Simulate process loss after immutable remote write but before settlement.
    assert.equal((await distributor.publish({...c,bytes:stale.bytes,targets:['one']})).allVerified,true);
    await expire();
    assert.equal((await runner()(base)).status,'progress');
    assert.equal(await jobs().settle({...c,target:'one',leaseToken:stale.leaseToken,result:null}),false);
    assert.deepEqual((await jobs().read(c)).verifiedTargets,['one']);
    assert.equal((await runner()(base)).status,'retry');assert.equal((await runner()(base)).status,'idle');
    await due();assert.equal((await runner()(base)).status,'blocked');
    assert.equal((await jobs().read(c)).state,'blocked');assert.equal((await runner()(base)).status,'idle');
    const blocked=await jobs().list({...base,state:'blocked'});assert.deepEqual(blocked.items.map(x=>x.backupId),[c.backupId]);assert.equal(Object.hasOwn(blocked.items[0],'bytes'),false);
    offline=false;assert.equal(await jobs().requeue(c),true);
    assert.equal((await runner()(base)).status,'completed');assert.equal(await jobs().isComplete({...c,manifestId}),true);
    assert.equal(await jobs().isComplete({...c,manifestId:'f'.repeat(64)}),false);
    assert.deepEqual(await stores[0].get(c),stale.bytes);assert.deepEqual(await stores[1].get(c),stale.bytes);assert.equal(seals,1);
    // Adoption of exact pre-existing ciphertext, with no second encryption.
    const otherManifest=await completed(d);
    const original=await raw.seal({...d,record:await catalog().read(d)});
    await stores[0].put({...d,bytes:original});
    await assert.rejects(jobs().enqueue({...d,targets,maxAttempts:1,mode:'adopt',passportBytes:stale.bytes}));
    assert.equal((await jobs().enqueue({...d,targets,maxAttempts:1,mode:'adopt',passportBytes:original})).status,'queued');
    assert.equal(seals,1);
    const dead=await jobs().claim(base);assert.deepEqual(dead.bytes,original);
    await expire();assert.equal(await jobs().claim(base),null);assert.equal((await jobs().read(d)).state,'blocked');
    assert.equal(await jobs().requeue(d),true);assert.equal((await runner()(base)).status,'progress');assert.equal((await runner()(base)).status,'completed');
    assert.equal(await jobs().isComplete({...d,manifestId:otherManifest}),true);
    const retiredManifest=await completed(retired);
    await pool.query('INSERT INTO shared_backup_retention(application_id,environment,backup_id,manifest_id,targets) VALUES($1,$2,$3,$4,$5)',[retired.applicationId,retired.environment,retired.backupId,retiredManifest,'["disk"]']);
    await assert.rejects(jobs().enqueue({...retired,targets,mode:'new'}),/Invalid/);
    assert.equal((await jobs().enqueueNext({...base,targets,mode:'new'})).status,'idle');
    assert.equal(await jobs().claim({...base,environment:'other'}),null);
    allowed=false;await assert.rejects(jobs().read(c),/denied/);await assert.rejects(runner()(base),/denied/);
  }finally{
    await Promise.all(roots.map(root=>rm(root,{recursive:true,force:true})));
    try{for(const t of ['shared_backup_passport_jobs','shared_backup_retention','shared_backup_delivery_jobs','shared_backup_catalog'])
      await pool.query('DELETE FROM '+t+' WHERE application_id=$1',[base.applicationId]);}finally{await pool.end();}
  }
});
