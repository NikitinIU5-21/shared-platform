import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createMediaService} from '../packages/media-core/index.js';
import {createFilesystemMediaObjectStore} from '../packages/media-core/filesystem-store.js';
import {createMediaRotation} from '../packages/media-core/rotation.js';
import {createPostgresMediaRotationStore} from '../packages/media-core/postgres-rotation-store.js';
import {createKeyProvider} from '../packages/security-core/key-provider.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {createMediaHolds} from '../packages/media-core/legal-holds.js';
import {createPostgresMediaHoldStore} from '../packages/media-core/postgres-hold-store.js';
import {createPostgresMediaMetadataStore} from '../packages/media-core/postgres-store.js';

test('PostgreSQL media metadata store is app-scoped and deletion is idempotent',async()=>{
  if(!process.env.TEST_PG_URL)throw Error('TEST_PG_URL required');
  const pool=new pg.Pool({connectionString:process.env.TEST_PG_URL});
  try{
    const exists=await pool.query("SELECT to_regclass('public.shared_media_objects') AS media");
    if(!exists.rows[0].media)await pool.query(await readFile(new URL('../database/postgresql/008_media.sql',import.meta.url),'utf8'));
    if(!(await pool.query("SELECT to_regclass('public.shared_media_holds') AS t")).rows[0].t)await pool.query(await readFile(new URL('../database/postgresql/014_media_holds.sql',import.meta.url),'utf8'));
    if(!(await pool.query("SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='shared_media_objects' AND column_name='rotation_target_key_id'")).rowCount)await pool.query(await readFile(new URL('../database/postgresql/017_media_rotation.sql',import.meta.url),'utf8'));
    const store=createPostgresMediaMetadataStore(pool),applicationId='media-it-'+randomUUID(),otherApp='media-it-other-'+randomUUID();
    const objectId=randomUUID(),metadata={applicationId,objectId,ownerId:'user-1',mimeType:'image/webp',
      sizeBytes:1234,width:100,height:200,keyId:'media-key-1',createdAt:1700000000,status:'active'};
    assert.equal(await store.insert(metadata),true);
    assert.equal(await store.insert(metadata),false);
    assert.deepEqual(await store.find(applicationId,objectId),metadata);
    assert.equal(await store.find(otherApp,objectId),null);
    const holds=createMediaHolds({applicationId,store:createPostgresMediaHoldStore(pool),authorize:c=>c.context==='admin'});
    const input={objectId,context:'admin'};
    await assert.rejects(holds.place({...input,context:'guest'}),/forbidden/);
    const h1=await holds.place(input),h2=await holds.place(input);
    assert.equal((await holds.list(input)).length,2);
    assert.equal(await createMediaHolds({applicationId:otherApp,store:createPostgresMediaHoldStore(pool),authorize:()=>true}).place(input),null);
    assert.equal(await store.markDeleting({applicationId,objectId,ownerId:'user-1'}),false);
    await assert.rejects(pool.query("UPDATE shared_media_objects SET status='deleting' WHERE application_id=$1 AND object_id=$2",[applicationId,objectId]),{code:'23503'});
    await assert.rejects(pool.query("DELETE FROM shared_media_objects WHERE application_id=$1 AND object_id=$2",[applicationId,objectId]),{code:'23503'});
    assert.equal(await holds.release({...input,holdId:h1.holdId}),true);
    assert.equal(await store.markDeleting({applicationId,objectId,ownerId:'user-1'}),false);
    assert.equal(await holds.release({...input,holdId:h2.holdId}),true);
    assert.equal(await store.markDeleting({applicationId,objectId,ownerId:'wrong-owner'}),false);
    assert.equal(await store.markDeleting({applicationId,objectId,ownerId:'user-1'}),true);
    assert.equal(await store.markDeleting({applicationId,objectId,ownerId:'user-1'}),true);
    assert.equal((await store.find(applicationId,objectId)).status,'deleting');
    assert.equal(await holds.place(input),null);
    assert.equal(await store.delete({applicationId,objectId,ownerId:'wrong-owner'}),false);
    assert.equal(await store.delete({applicationId,objectId,ownerId:'user-1'}),true);
    assert.equal(await store.delete({applicationId,objectId,ownerId:'user-1'}),false);
    assert.equal(await store.find(applicationId,objectId),null);
    await assert.rejects(store.insert({...metadata,objectId:'../../escape'}));
    await assert.rejects(store.insert({...metadata,sizeBytes:0}));
    await assert.rejects(store.insert({...metadata,mimeType:'image/svg+xml'}));

    const root=await mkdtemp(join(tmpdir(),'media-rotation-'));
    try{
      const files=createFilesystemMediaObjectStore({rootDir:root});
      const old=Buffer.alloc(32,21),next=Buffer.alloc(32,22);
      const keys=k=>createKeyProvider({activeKeyId:k,resolveKey:id=>id==='old'?old:id==='new'?next:null});
      const bytes=Buffer.from('89504e470d0a1a0a000102030405','hex');
      const processImage=async()=>({bytes,mimeType:'image/png',width:1,height:1,reencoded:true,metadataRemoved:true});
      const service=(app,k)=>createMediaService({applicationId:app,objectStore:files,metadataStore:store,keyProvider:keys(k),processImage,authorize:c=>c.actorId===c.ownerId});
      const before=await service(applicationId,'old').upload({actorId:'u',ownerId:'u',bytes});
      const after=service(applicationId,'new');
      const held=await service(applicationId,'old').upload({actorId:'u',ownerId:'u',bytes});
      const foreign=await service(otherApp,'old').upload({actorId:'u',ownerId:'u',bytes});
      const h=await holds.place({objectId:held.objectId,context:'admin'});
      const cfg={applicationId,store:createPostgresMediaRotationStore(pool),keyProvider:keys('new'),authorize:c=>c.context==='worker'};
      const rotation=createMediaRotation({...cfg,objectStore:files});
      const input={sourceKeyId:'old',limit:1,context:'worker'};
      await assert.rejects(rotation.runBatch({...input,context:'guest'}),/forbidden/);
      const interrupted=createMediaRotation({...cfg,objectStore:{get:files.get,replace:async r=>{await files.replace(r);throw Error('simulated crash after replacement');}}});
      await assert.rejects(interrupted.runBatch(input),/simulated crash/);
      const pending=await store.find(applicationId,before.objectId);
      assert.equal(pending.keyId,'old');assert.equal(pending.rotationTargetKeyId,'new');
      assert.equal((await files.get({applicationId,objectId:before.objectId})).keyId,'new');
      assert.deepEqual((await after.get({actorId:'u',objectId:before.objectId})).bytes,bytes);
      assert.equal(await after.get({actorId:'guest',objectId:before.objectId}),null);
      assert.deepEqual(await rotation.runBatch(input),{rotated:1,remaining:1});
      const done=await store.find(applicationId,before.objectId);
      assert.equal(done.keyId,'new');assert.equal(done.rotationTargetKeyId,undefined);assert.equal(done.createdAt,before.createdAt);
      assert.deepEqual(await rotation.runBatch(input),{rotated:0,remaining:1});
      assert.equal((await files.get({applicationId:otherApp,objectId:foreign.objectId})).keyId,'old');
      assert.equal(await holds.release({objectId:held.objectId,holdId:h.holdId,context:'admin'}),true);
      assert.deepEqual(await rotation.runBatch(input),{rotated:1,remaining:0});
      assert.equal(await after.delete({actorId:'u',objectId:before.objectId}),true);
      assert.equal(await after.delete({actorId:'u',objectId:held.objectId}),true);
      assert.equal(await service(otherApp,'old').delete({actorId:'u',objectId:foreign.objectId}),true);
    }finally{await rm(root,{recursive:true,force:true});}
  }finally{await pool.end();}
});

test('quota audit reads real PostgreSQL metadata and encrypted filesystem objects',async()=>{
 const {createPostgresMediaQuotaStore}=await import('../packages/media-core/postgres-quota-store.js');
 const {createMediaQuotaService}=await import('../packages/media-core/quotas.js');
 const {createMediaQuotaAudit,createMediaQuotaReverseAudit}=await import('../packages/media-core/quota-audit.js');
 const {createPostgresMediaMaintenanceBarrier}=await import('../packages/media-core/postgres-maintenance-barrier.js');
 const {createQuotaRecoveryPlan}=await import('../packages/media-core/quota-recovery-plan.js');
 if(!process.env.TEST_PG_URL)throw Error('TEST_PG_URL required');
 const pool=new pg.Pool({connectionString:process.env.TEST_PG_URL});
 const root=await mkdtemp(join(tmpdir(),'media-quota-audit-'));
 const applicationId='audit-'+randomUUID(),ownerId='owner';
 try{
  await pool.query(await readFile(new URL('../database/postgresql/040_media_quotas.sql',import.meta.url),'utf8'));
  const metadataStore=createPostgresMediaMetadataStore(pool),objectStore=createFilesystemMediaObjectStore({rootDir:root});
  const quotaService=createMediaQuotaService({applicationId,store:createPostgresMediaQuotaStore(pool)});
  const barrier=createPostgresMediaMaintenanceBarrier(pool);
  const bytes=Buffer.from('89504e470d0a1a0a000102030405','hex');
  const service=createMediaService({applicationId,metadataStore,objectStore,quotaService,maintenanceBarrier:barrier,keyProvider:createKeyProvider({activeKeyId:'test',resolveKey:()=>Buffer.alloc(32,42)}),processImage:async()=>({bytes,mimeType:'image/png',width:1,height:1,reencoded:true,metadataRemoved:true}),authorize:()=>true});
  const live=await service.upload({actorId:ownerId,ownerId,bytes});
  const orphan=randomUUID();
  await quotaService.reserve({ownerId,objectId:orphan,estimatedBytes:10});
  const cfg={quotaService,metadataStore,objectStore,authorize:()=>true,canMaintain:()=>true};
  const audit=createMediaQuotaAudit(cfg),reverseAudit=createMediaQuotaReverseAudit(cfg);
  const planner=createQuotaRecoveryPlan({applicationId,barrier,audit,reverseAudit,authorize:()=>true,hasHold:()=>false});
  const report=await planner({ownerId,actor:'admin'});
  assert.deepEqual(report.candidates.map(c=>[c.objectId,c.category]),[[orphan,'orphan_quota_entry']]);
  assert.equal(report.repairPerformed,false);
  assert.equal((await quotaService.usage({ownerId})).objects,2);
  assert.ok(await objectStore.get({applicationId,objectId:live.objectId}));
  await service.delete({actorId:ownerId,objectId:live.objectId});
  await quotaService.release({ownerId,objectId:orphan});
 }finally{await rm(root,{recursive:true,force:true});await pool.end();}
});
