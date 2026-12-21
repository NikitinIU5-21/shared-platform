import {createRateKeyRotation} from '../packages/notification-core/rate-key-rotation.js';
import {createPostgresRateKeyRotationStore} from '../packages/notification-core/postgres-rate-key-rotation-store.js';
import {createIdempotencyRotation} from '../packages/notification-core/idempotency-rotation.js';
import {createPostgresIdempotencyRotationStore} from '../packages/notification-core/postgres-idempotency-rotation-store.js';
import {createNotificationOwnerMigration} from '../packages/notification-core/owner-migration.js';
import {createPostgresNotificationOwnerMigrationStore} from '../packages/notification-core/postgres-owner-migration-store.js';
import {createNotificationOwnerRotation} from '../packages/notification-core/owner-rotation.js';
import {createPostgresNotificationOwnerRotationStore} from '../packages/notification-core/postgres-owner-rotation-store.js';
import {createNotificationLookupInventory} from '../packages/notification-core/lookup-inventory.js';
import {createPostgresNotificationLookupInventoryStore} from '../packages/notification-core/postgres-lookup-inventory-store.js';
import {createHmac as domainHmac} from 'node:crypto';
import {createArchiveRotation} from '../packages/auth-core/archive-rotation.js';
import {createPostgresArchiveRotationStore} from '../packages/auth-core/postgres-archive-rotation-store.js';
import {createHash as archiveHash} from 'node:crypto';
import {createNotificationRotation} from '../packages/notification-core/rotation.js';
import {createPostgresNotificationRotationStore} from '../packages/notification-core/postgres-rotation-store.js';
import {encryptBytes as sealRotation,decryptBytes as openRotation} from '../packages/security-core/index.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {createNotificationHolds} from '../packages/notification-core/legal-holds.js';
import {createPostgresNotificationHoldStore} from '../packages/notification-core/postgres-hold-store.js';
import {createStreamExport,createStreamingMediaProvider} from '../packages/auth-core/stream-export.js';
import {createPostgresStreamExportStore} from '../packages/auth-core/postgres-stream-export-store.js';
import {createExportArchive,createOwnedMediaExport,jsonExportEntry} from '../packages/auth-core/export-archive.js';
import {createPostgresExportStore} from '../packages/auth-core/postgres-export-store.js';
import {createKeyProvider} from '../packages/security-core/key-provider.js';
import {createRetentionRunner} from '../packages/auth-core/retention.js';
import {createPostgresRetentionStore} from '../packages/auth-core/postgres-retention-store.js';
import {createAccountCleanup} from '../packages/auth-core/cleanup.js';
import {createPostgresAccountCleanupStore} from '../packages/auth-core/postgres-cleanup-store.js';
import {createAccountLifecycle} from '../packages/auth-core/lifecycle.js';
import {createPostgresAccountLifecycleStore} from '../packages/auth-core/postgres-lifecycle-store.js';
import {createNotificationPreferences,createPostgresNotificationPreferenceStore} from '../packages/notification-core/preferences.js';
import {createNotificationService} from '../packages/notification-core/index.js';
import {createNotificationQueue,createNotificationWorker} from '../packages/notification-core/queue.js';
import {createPostgresNotificationQueueStore} from '../packages/notification-core/postgres-queue-store.js';

test('PostgreSQL notification queue is durable, encrypted, idempotent and rate-limited',async()=>{
  if(!process.env.TEST_PG_URL)throw Error('TEST_PG_URL required');
  const pool=new pg.Pool({connectionString:process.env.TEST_PG_URL});
  try{
    const exists=await pool.query("SELECT to_regclass('public.shared_notification_jobs') AS jobs,to_regclass('public.shared_notification_rate_limits') AS rates");
    if(!exists.rows[0].jobs||!exists.rows[0].rates)
      await pool.query(await readFile(new URL('../database/postgresql/006_notification_queue.sql',import.meta.url),'utf8'));
    const historyColumn=await pool.query("SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='shared_notification_jobs' AND column_name='owner_digest'");
    if(historyColumn.rowCount===0)await pool.query(await readFile(new URL('../database/postgresql/008_notification_history.sql',import.meta.url),'utf8'));
    if(!(await pool.query("SELECT to_regclass('public.shared_notification_preferences') AS t")).rows[0].t)
      await pool.query(await readFile(new URL('../database/postgresql/009_notification_preferences.sql',import.meta.url),'utf8'));
    if(!(await pool.query("SELECT to_regclass('public.shared_notification_owner_rotations') AS t")).rows[0].t)await pool.query(await readFile(new URL('../database/postgresql/023_notification_owner_rotation.sql',import.meta.url),'utf8'));
    if(!(await pool.query("SELECT to_regclass('public.shared_notification_idempotency_keys') AS t")).rows[0].t)await pool.query(await readFile(new URL('../database/postgresql/024_notification_idempotency_keys.sql',import.meta.url),'utf8'));
    if(!(await pool.query("SELECT to_regclass('public.shared_notification_rate_keys') AS t")).rows[0].t)await pool.query(await readFile(new URL('../database/postgresql/025_notification_rate_keys.sql',import.meta.url),'utf8'));
    if(!(await pool.query("SELECT to_regclass('public.shared_notification_holds') AS t")).rows[0].t)
      await pool.query(await readFile(new URL('../database/postgresql/013_notification_holds.sql',import.meta.url),'utf8'));
    const app='queue-it-'+randomUUID(),key=Buffer.alloc(32,0x33),lookup=Buffer.alloc(32,0x44);
    const queue=createNotificationQueue({store:createPostgresNotificationQueueStore(pool),applicationId:app,activeKeyId:'k1',
      getEncryptionKey:id=>id==='k1'?key:null,lookupKey:lookup,providerScopes:{email:'smtp-primary',webpush:'webpush-primary'},minIntervalMs:{email:1000,webpush:500}});
    const service=createNotificationService({applicationName:'Queue Test',transports:{},locale:'ru'});
    const message=(to,title)=>service.prepare({channel:'email',to,kind:'reminder',data:{title,body:'Тренировка завтра в 10:00'}});
    const first=await queue.enqueue({idempotencyKey:'event-1',ownerId:'user-a',message:message('same@example.test','One')});
    const duplicate=await queue.enqueue({idempotencyKey:'event-1',ownerId:'user-a',message:message('same@example.test','One')});
    const second=await queue.enqueue({idempotencyKey:'event-2',ownerId:'user-a',message:message('same@example.test','Two')});
    const other=await queue.enqueue({idempotencyKey:'event-3',ownerId:'user-b',message:message('other@example.test','Other')});
    await pool.query('UPDATE shared_notification_jobs SET available_at_ms=0,created_at_ms=CASE job_id WHEN $2 THEN 1 WHEN $3 THEN 2 WHEN $4 THEN 3 ELSE created_at_ms END WHERE application_id=$1',[app,first.jobId,second.jobId,other.jobId]);
    assert.equal(first.duplicate,false);assert.equal(duplicate.duplicate,true);assert.equal(first.jobId,duplicate.jobId);
    const stored=(await pool.query('SELECT payload_envelope,rate_key,status FROM shared_notification_jobs WHERE application_id=$1 AND job_id=$2',[app,first.jobId])).rows[0];
    assert.equal(stored.status,'queued');assert.equal(JSON.stringify(stored.payload_envelope).includes('same@example.test'),false);
    assert.equal(JSON.stringify(stored.payload_envelope).includes('Тренировка завтра'),false);
    const claimedFirst=await queue.claim();assert.equal(claimedFirst.jobId,first.jobId);
    const claimedOther=await queue.claim();assert.equal(claimedOther.jobId,other.jobId);
    assert.equal(claimedFirst.message.destination,'same@example.test');
    assert.equal(await queue.acknowledge(claimedFirst),true);assert.equal(await queue.acknowledge(claimedOther),true);
    assert.equal(await queue.claim(),null);
    const secondRow=(await pool.query('SELECT rate_key FROM shared_notification_jobs WHERE application_id=$1 AND job_id=$2',[app,second.jobId])).rows[0];
    await pool.query('UPDATE shared_notification_rate_limits SET next_allowed_at_ms=0 WHERE application_id=$1 AND rate_key=$2',[app,secondRow.rate_key]);
    await pool.query('UPDATE shared_notification_jobs SET available_at_ms=0 WHERE application_id=$1 AND job_id=$2',[app,second.jobId]);
    const claimedSecond=await queue.claim();assert.equal(claimedSecond.jobId,second.jobId);
    assert.equal(await queue.retry(claimedSecond,{errorCode:'provider_busy',delaySeconds:30}),true);
    await pool.query('UPDATE shared_notification_rate_limits SET next_allowed_at_ms=0 WHERE application_id=$1 AND rate_key=$2',[app,secondRow.rate_key]);
    await pool.query('UPDATE shared_notification_jobs SET available_at_ms=0 WHERE application_id=$1 AND job_id=$2',[app,second.jobId]);
    const retried=await queue.claim();assert.equal(retried.jobId,second.jobId);assert.equal(retried.attempts,2);
    assert.equal(await queue.fail(retried,{errorCode:'test_terminal'}),true);
    const final=(await pool.query('SELECT status,attempts,last_error_code FROM shared_notification_jobs WHERE application_id=$1 AND job_id=$2',[app,second.jobId])).rows[0];
    assert.deepEqual(final,{status:'failed',attempts:2,last_error_code:'test_terminal'});
    await pool.query('UPDATE shared_notification_jobs SET updated_at_ms=CASE job_id WHEN $2 THEN 1 WHEN $3 THEN 2 ELSE updated_at_ms END WHERE application_id=$1',[app,first.jobId,second.jobId]);
    const history1=await queue.listHistory({ownerId:'user-a',limit:1});
    assert.equal(history1.items.length,1);assert.equal(history1.items[0].jobId,second.jobId);assert.equal(history1.items[0].status,'failed');assert.ok(history1.nextCursor);
    const history2=await queue.listHistory({ownerId:'user-a',limit:1,cursor:history1.nextCursor});
    assert.equal(history2.items.length,1);assert.equal(history2.items[0].jobId,first.jobId);assert.equal(history2.nextCursor,null);
    assert.equal('destination' in history2.items[0],false);assert.equal('subject' in history2.items[0],false);assert.equal('body' in history2.items[0],false);
    const historyB=await queue.listHistory({ownerId:'user-b'});
    assert.equal(historyB.items.length,1);assert.equal(historyB.items[0].jobId,other.jobId);
    const ownerRow=(await pool.query('SELECT owner_digest FROM shared_notification_jobs WHERE application_id=$1 AND job_id=$2',[app,first.jobId])).rows[0];
    assert.match(ownerRow.owner_digest,/^[a-f0-9]{64}$/);assert.notEqual(ownerRow.owner_digest,'user-a');
    const pending=await queue.enqueue({idempotencyKey:'event-pending',ownerId:'user-a',message:message('pending@example.test','Pending')});
    await pool.query('UPDATE shared_notification_jobs SET updated_at_ms=0 WHERE application_id=$1 AND job_id=$2',[app,pending.jobId]);
    assert.equal(await queue.pruneHistory({beforeMs:3,limit:1}),1);
    assert.equal(await queue.pruneHistory({beforeMs:3,limit:10}),1);
    const afterPrune=await queue.listHistory({ownerId:'user-a'});
    assert.deepEqual(afterPrune.items.map(x=>[x.jobId,x.status]),[[pending.jobId,'queued']]);
    const pendingClaim=await queue.claim();assert.equal(pendingClaim.jobId,pending.jobId);assert.equal(await queue.acknowledge(pendingClaim),true);
    await assert.rejects(queue.listHistory({ownerId:'user-a',cursor:'not-a-valid-cursor'}));
    const pushMessage={channel:'webpush',destination:'b'.repeat(64),subject:'MySportDiary',body:'Workout reminder',kind:'reminder'};
    const pushJob=await queue.enqueue({idempotencyKey:'webpush-event-1',message:pushMessage});
    await pool.query('UPDATE shared_notification_jobs SET available_at_ms=0 WHERE application_id=$1 AND job_id=$2',[app,pushJob.jobId]);
    const pushClaim=await queue.claim();assert.equal(pushClaim.jobId,pushJob.jobId);assert.equal(pushClaim.message.channel,'webpush');
    assert.equal(pushClaim.message.destination,'b'.repeat(64));assert.equal(await queue.acknowledge(pushClaim),true);
    await assert.rejects(queue.enqueue({idempotencyKey:'webpush-invalid',message:{...pushMessage,destination:'https://push.example.test/endpoint'}}));
    const preferenceStore=createPostgresNotificationPreferenceStore(pool);
    const preferences=createNotificationPreferences({store:preferenceStore,applicationId:app,lookupKey:lookup});
    let sends=0;const worker=createNotificationWorker({queue,preferences,transports:{email:async()=>{sends++;return true;}}});
    const add=(id,ownerId,kind='reminder')=>queue.enqueue({idempotencyKey:id,ownerId,message:{channel:'email',destination:id+'@example.test',subject:'Test',body:'Test',kind}});
    await preferences.set({ownerId:'user-a',key:'channel:email',enabled:true});
    await preferences.set({ownerId:'user-a',key:'kind:reminder',enabled:true});
    await add('prefs-denied','user-a');
    await preferences.set({ownerId:'user-a',key:'kind:reminder',enabled:false});
    assert.equal((await worker.runOnce()).status,'failed');assert.equal(sends,0);
    assert.equal((await queue.listHistory({ownerId:'user-a'})).items.find(x=>x.lastErrorCode==='preferences_disabled').status,'failed');
    await preferences.set({ownerId:'user-a',key:'kind:reminder',enabled:true});
    await add('prefs-allowed','user-a');assert.equal((await worker.runOnce()).status,'sent');
    await add('prefs-other','user-b');assert.equal((await worker.runOnce()).status,'failed');
    await add('prefs-ownerless',null);assert.equal((await worker.runOnce()).status,'failed');
    await add('prefs-security','user-b','password_changed');assert.equal((await worker.runOnce()).status,'sent');assert.equal(sends,2);
    const otherApp=createNotificationPreferences({store:preferenceStore,applicationId:app+'-other',lookupKey:lookup});
    assert.equal((await otherApp.get('user-a'))['channel:email'],false);
    assert.equal((await createNotificationPreferences({store:preferenceStore,applicationId:app,lookupKey:lookup}).get('user-a'))['kind:reminder'],true);
    // These migrations may already be present from the preceding CI integration tests.
    await pool.query(await readFile(new URL('../database/postgresql/001_sessions.sql',import.meta.url),'utf8'));
    for(const [table,file] of [['shared_auth_accounts','002_accounts_profiles.sql'],['shared_auth_deletion_requests','010_account_lifecycle.sql'],['shared_media_objects','008_media.sql']]){
      if(!(await pool.query('SELECT to_regclass($1) AS t',[table])).rows[0].t)await pool.query(await readFile(new URL('../database/postgresql/'+file,import.meta.url),'utf8'));
    }
    const ca='cleanup-'+randomUUID(), cb=ca+'-other', owner=randomUUID(), otherOwner=randomUUID();
    await pool.query("INSERT INTO shared_auth_accounts(application_id,subject_id,status,created_at,updated_at) VALUES($1,$2,'active',1,1)",[ca,owner]);
    const qFor=applicationId=>createNotificationQueue({store:createPostgresNotificationQueueStore(pool),applicationId,activeKeyId:'k1',getEncryptionKey:()=>key,lookupKey:lookup,providerScopes:{email:'smtp'},minIntervalMs:{email:0}});
    const cq=qFor(ca), oq=qFor(cb);
    const enq=(q,id,ownerId)=>q.enqueue({idempotencyKey:id,ownerId,message:message(id+'@example.test','Test')});
    await enq(cq,'processing',owner);const processing=await cq.claim();
    await enq(cq,'owned1',owner);await enq(cq,'owned2',owner);await enq(cq,'other',otherOwner);await enq(oq,'otherapp',owner);
    const prefFor=applicationId=>createNotificationPreferences({store:preferenceStore,applicationId,lookupKey:lookup});
    for(const [a,o] of [[ca,owner],[ca,otherOwner],[cb,owner]])await prefFor(a).set({ownerId:o,key:'channel:email',enabled:true});
    const ids=[randomUUID(),randomUUID()].sort(), otherId=randomUUID();
    const mediaRows=[[ca,owner,ids[0]],[ca,owner,ids[1]],[ca,otherOwner,otherId],[cb,owner,ids[0]]];
    for(const [a,o,i] of mediaRows)await pool.query("INSERT INTO shared_media_objects(application_id,owner_id,object_id,mime_type,size_bytes,width,height,key_id,created_at) VALUES($1,$2,$3,'image/png',1,1,1,'key',1)",[a,o,i]);
    const bytes=new Set(mediaRows.map(([a,o,i])=>a+':'+i));let failObject=true,allowed=false;
    const cleanup=createAccountCleanup({applicationId:ca,lookupKey:lookup,store:createPostgresAccountCleanupStore(pool),authorize:c=>c.context==='worker',canClean:()=>allowed,objectStore:{delete:async({applicationId,objectId})=>{if(failObject)throw Error('offline');bytes.delete(applicationId+':'+objectId);return true;}}});
    const lifecycle=createAccountLifecycle({applicationId:ca,store:createPostgresAccountLifecycleStore(pool),authorize:c=>c.context==='worker',canErase:cleanup.canErase});
    if(!(await pool.query("SELECT to_regclass('public.shared_export_archives') AS t")).rows[0].t)
      await pool.query(await readFile(new URL('../database/postgresql/011_export_archives.sql',import.meta.url),'utf8'));
    const archiveStore=createPostgresExportStore(pool),keyProvider=createKeyProvider({activeKeyId:'k1',resolveKey:()=>key});
    const archive=createExportArchive({applicationId:ca,store:archiveStore,keyProvider,authorize:c=>c.context==='worker',
      providers:{auth:async()=>[jsonExportEntry('profile.json',{name:'Synthetic export secret'})],media:createOwnedMediaExport({store:archiveStore,mediaService:{get:async({actorId,objectId})=>{assert.equal(actorId,owner);assert.ok(ids.includes(objectId));return {objectId,mimeType:'image/png',bytes:Buffer.from('x')};}}})}});
    const arInput={subjectId:owner,context:'worker'};
    await assert.rejects(archive.create({...arInput,context:'guest'}),/forbidden/);
    const ar1=await archive.create(arInput), ar2=await archive.create(arInput);
    const downloaded=await archive.download({...arInput,archiveId:ar1.archiveId});
    assert.equal(downloaded.bytes.length,ar1.sizeBytes);assert.ok(downloaded.bytes.includes(Buffer.from('Synthetic export secret')));
    assert.ok(downloaded.bytes.includes(Buffer.from('media/'+ids[0]+'.png')));assert.ok(!downloaded.bytes.includes(Buffer.from(otherId)));
    assert.equal(await archive.download({...arInput,subjectId:otherOwner,archiveId:ar1.archiveId}),null);
    const storedArchive=(await pool.query('SELECT envelope FROM shared_export_archives WHERE application_id=$1 AND archive_id=$2',[ca,ar1.archiveId])).rows[0];
    assert.ok(!JSON.stringify(storedArchive).includes('Synthetic export secret'));
    await pool.query('UPDATE shared_export_archives SET created_at=1,expires_at=61 WHERE application_id=$1 AND archive_id=$2',[ca,ar1.archiveId]);
    assert.equal(await archive.download({...arInput,archiveId:ar1.archiveId}),null);assert.equal(await archive.prune({context:'worker',limit:1}),1);
    if(!(await pool.query("SELECT to_regclass('public.shared_stream_exports') AS t")).rows[0].t)
      await pool.query(await readFile(new URL('../database/postgresql/012_stream_exports.sql',import.meta.url),'utf8'));
    const streamStore=createPostgresStreamExportStore(pool);
    const stream=createStreamExport({applicationId:ca,store:streamStore,keyProvider,authorize:c=>c.context==='worker',
      providers:{app:async function*(){yield {name:'large.bin',bytes:Buffer.alloc(2*1048576,65)};},media:createStreamingMediaProvider({store:streamStore,mediaService:{get:async({actorId,objectId})=>{assert.equal(actorId,owner);assert.ok(ids.includes(objectId));return {objectId,mimeType:'image/png',bytes:Buffer.from('x')};}}})}});
    const large=await stream.create(arInput);assert.equal(large.chunkCount,3);
    const streamDownload=await stream.download({...arInput,archiveId:large.archiveId});let streamBytes=0;
    for await(const part of streamDownload.body)streamBytes+=part.length;
    assert.equal(streamBytes,large.sizeBytes);
    assert.equal(await stream.download({...arInput,subjectId:otherOwner,archiveId:large.archiveId}),null);
    {
      const next=Buffer.alloc(32,82),target='archive-k2';
      const keys=createKeyProvider({activeKeyId:target,resolveKey:k=>k==='k1'?key:k===target?next:null});
      const onlyNew=createKeyProvider({activeKeyId:target,resolveKey:k=>k===target?next:null});
      const rotationStore=createPostgresArchiveRotationStore(pool);
      const rotation=createArchiveRotation({applicationId:ca,store:rotationStore,keyProvider:keys,authorize:c=>c.context==='worker'});
      const cfg={sourceKeyId:'k1',limit:1,context:'worker'};
      const ai={...arInput,archiveId:ar2.archiveId},si={...arInput,archiveId:large.archiveId};
      const before=(await archive.download(ai)).bytes;
      const hash=async s=>{const d=await s.download(si),h=archiveHash('sha256');for await(const part of d.body)h.update(part);return h.digest('hex');};
      const original=await hash(stream);
      const foreign=createExportArchive({applicationId:cb,store:archiveStore,keyProvider,authorize:()=>true,providers:{app:()=>[jsonExportEntry('x.json',{a:1})]}});
      await pool.query("INSERT INTO shared_auth_accounts(application_id,subject_id,status,created_at,updated_at) VALUES($1,$2,'active',1,1)",[cb,owner]);
      const foreignRow=await foreign.create(arInput);
      await assert.rejects(rotation.runBatch({...cfg,kind:'archives',context:'guest'}),/forbidden/);
      const missing=createArchiveRotation({applicationId:ca,store:rotationStore,keyProvider:onlyNew,authorize:()=>true});
      await assert.rejects(missing.runBatch({...cfg,kind:'archives'}),/key unavailable/);
      assert.equal(await rotation.countRemaining({...cfg,kind:'archives'}),1);
      assert.deepEqual(await rotation.runBatch({...cfg,kind:'archives'}),{rotated:1,remaining:0});
      assert.deepEqual(await rotation.runBatch({...cfg,kind:'stream_chunks'}),{rotated:1,remaining:2});
      const reader=k=>createStreamExport({applicationId:ca,store:streamStore,keyProvider:k,authorize:()=>true,providers:{app:async function*(){}}});
      assert.equal(await hash(reader(keys)),original);
      assert.deepEqual(await rotation.runBatch({...cfg,kind:'stream_seals'}),{rotated:1,remaining:0});
      assert.deepEqual(await rotation.runBatch({...cfg,kind:'stream_chunks',limit:2}),{rotated:2,remaining:0});
      assert.equal(await hash(reader(onlyNew)),original);
      const newReader=createExportArchive({applicationId:ca,store:archiveStore,keyProvider:onlyNew,authorize:()=>true,providers:{app:()=>[]}});
      const result=await newReader.download(ai);assert.deepEqual(result.bytes,before);assert.equal(result.expiresAt,ar2.expiresAt);
      assert.equal(await newReader.download({...ai,subjectId:otherOwner}),null);
      assert.equal((await pool.query("SELECT envelope->>'keyId' AS k FROM shared_export_archives WHERE application_id=$1 AND archive_id=$2",[cb,foreignRow.archiveId])).rows[0].k,'k1');
      await pool.query('DELETE FROM shared_export_archives WHERE application_id=$1 AND archive_id=$2',[cb,foreignRow.archiveId]);
    }
    const abandoned='f'.repeat(64);await streamStore.begin({applicationId:ca,subjectId:owner,archiveId:abandoned,ttlSeconds:60});
    assert.equal(await stream.download({...arInput,archiveId:abandoned}),null);
    await pool.query('UPDATE shared_stream_exports SET created_at=1,expires_at=61 WHERE application_id=$1 AND archive_id=$2',[ca,abandoned]);
    assert.equal(await stream.prune({context:'worker',limit:1}),1);
    if(!(await pool.query("SELECT to_regclass('public.shared_media_holds') AS t")).rows[0].t)await pool.query(await readFile(new URL('../database/postgresql/014_media_holds.sql',import.meta.url),'utf8'));
    await pool.query('INSERT INTO shared_media_holds(application_id,object_id,hold_id,created_at) VALUES($1,$2,$3,1)',[ca,ids[1],'a'.repeat(64)]);
    if(!(await pool.query("SELECT to_regclass('public.shared_auth_preservation_holds') AS t")).rows[0].t)await pool.query(await readFile(new URL('../database/postgresql/015_auth_holds.sql',import.meta.url),'utf8'));
    if(!(await pool.query("SELECT to_regclass('public.shared_auth_deletion_progress') AS t")).rows[0].t)await pool.query(await readFile(new URL('../database/postgresql/016_deletion_orchestrator.sql',import.meta.url),'utf8'));
    const req=await lifecycle.beginDeletion({subjectId:owner,context:'worker'});
    assert.equal(await stream.download({...arInput,archiveId:large.archiveId}),null);
    assert.equal(await archive.download({...arInput,archiveId:ar2.archiveId}),null);
    await assert.rejects(archive.create(arInput),/account unavailable/);
    const input={subjectId:owner,requestId:req.requestId,context:'worker',limit:1};
    assert.equal((await cleanup.runBatch(input)).reason,'policy_or_barrier_pending');
    allowed=true;
    await assert.rejects(cleanup.runBatch({...input,requestId:'0'.repeat(64)}),/Stale/);
    await assert.rejects(cleanup.runBatch({...input,context:'guest'}),/forbidden/);
    await assert.rejects(cleanup.runBatch(input),/offline/);
    assert.equal((await pool.query('SELECT status FROM shared_media_objects WHERE application_id=$1 AND object_id=$2',[ca,ids[0]])).rows[0].status,'deleting');
    assert.equal(await cleanup.canErase(input),false);
    failObject=false;const batch=await cleanup.runBatch(input);assert.equal(batch.jobsRemoved,1);assert.equal(batch.mediaRemoved,1);assert.equal(batch.complete,false);
    assert.equal((await pool.query('SELECT status FROM shared_media_objects WHERE application_id=$1 AND object_id=$2',[ca,ids[1]])).rows[0].status,'active');
    assert.equal((await cleanup.runBatch(input)).mediaRemoved,0);
    assert.equal(await cleanup.canErase(input),false);
    await pool.query('DELETE FROM shared_media_holds WHERE application_id=$1 AND object_id=$2',[ca,ids[1]]);
    const batch2=await cleanup.runBatch(input);assert.equal(batch2.mediaRemoved,1);assert.deepEqual(batch2.remaining,{jobs:1,preferences:0,media:0});
    assert.equal((await lifecycle.finalizeDeletion(input)).erased,false);
    const holdStore=createPostgresNotificationHoldStore(pool),holds=createNotificationHolds({applicationId:ca,store:holdStore,authorize:c=>c.context==='worker'});
    const holdInput={jobId:processing.jobId,context:'worker'};
    assert.equal(await holds.place(holdInput),null);
    assert.equal(await cq.fail(processing,{errorCode:'account_deleted'}),true);
    await assert.rejects(holds.place({...holdInput,context:'guest'}),/forbidden/);
    const h1=await holds.place(holdInput),h2=await holds.place(holdInput);
    assert.equal((await holds.list(holdInput)).length,2);
    assert.equal(await holdStore.release({applicationId:cb,jobId:processing.jobId,holdId:h1.holdId}),false);
    await assert.rejects(pool.query('DELETE FROM shared_notification_jobs WHERE application_id=$1 AND job_id=$2',[ca,processing.jobId]),e=>e.code==='23503');
    assert.equal((await cleanup.runBatch(input)).complete,false);
    assert.equal((await lifecycle.finalizeDeletion(input)).erased,false);
    assert.equal(await holds.release({...holdInput,holdId:h1.holdId}),true);
    assert.equal((await cleanup.runBatch(input)).complete,false);
    assert.equal(await holds.release({...holdInput,holdId:h2.holdId}),true);
    assert.equal((await cleanup.runBatch(input)).complete,true);
    assert.equal((await cq.listHistory({ownerId:otherOwner})).items.length,1);assert.equal((await oq.listHistory({ownerId:owner})).items.length,1);
    assert.equal((await prefFor(ca).get(otherOwner))['channel:email'],true);assert.equal((await prefFor(cb).get(owner))['channel:email'],true);
    assert.deepEqual([...bytes].sort(),[ca+':'+otherId,cb+':'+ids[0]].sort());
    assert.equal((await lifecycle.finalizeDeletion(input)).erased,true);
    assert.equal((await pool.query('SELECT 1 FROM shared_export_archives WHERE application_id=$1 AND archive_id=$2',[ca,ar2.archiveId])).rowCount,0);
    assert.equal((await pool.query('SELECT 1 FROM shared_stream_export_chunks WHERE application_id=$1 AND archive_id=$2',[ca,large.archiveId])).rowCount,0);
    const terminal=await enq(oq,'old-terminal',owner);
    await pool.query("UPDATE shared_notification_jobs SET status='sent',sent_at_ms=1,updated_at_ms=1 WHERE application_id=$1 AND job_id=$2",[cb,terminal.jobId]);
    await pool.query("UPDATE shared_notification_jobs SET updated_at_ms=1 WHERE application_id=$1 AND status='queued'",[cb]);
    const retention=createRetentionRunner({applicationId:cb,store:createPostgresRetentionStore(pool),retentionDays:{notification_history:1},authorize:()=>true,canPrune:()=>true});
    const otherHolds=createNotificationHolds({applicationId:cb,store:holdStore,authorize:()=>true});
    const heldJob={jobId:terminal.jobId}, h3=await otherHolds.place(heldJob);
    assert.equal((await retention.runBatch({kind:'notification_history'})).removed,0);
    assert.equal(await oq.pruneHistory({beforeMs:3,limit:10}),0);
    assert.equal(await otherHolds.release({...heldJob,holdId:h3.holdId}),true);
    assert.equal((await retention.runBatch({kind:'notification_history'})).removed,1);
    assert.equal((await oq.listHistory({ownerId:owner})).items.length,1);
    assert.equal((await cq.listHistory({ownerId:otherOwner})).items.length,1);

    {
      for(const [table,file] of [['shared_telegram_attempts','004_telegram_links.sql'],['shared_max_attempts','005_max_links.sql']]){
        if(!(await pool.query('SELECT to_regclass($1) AS t',['public.'+table])).rows[0].t)await pool.query(await readFile(new URL('../database/postgresql/'+file,import.meta.url),'utf8'));
      }
      const a=app+'-rotate',b=a+'-other',subject=randomUUID(),old=Buffer.alloc(32,71),next=Buffer.alloc(32,72),source='old-R',target='new-R';
      const keys=createKeyProvider({activeKeyId:target,resolveKey:k=>k===source?old:k===target?next:null});
      const rotate=createNotificationRotation({applicationId:a,store:createPostgresNotificationRotationStore(pool),keyProvider:keys,authorize:c=>c.context==='worker'});
      const enc=(app,ownerId,objectId,v)=>sealRotation(Buffer.from(v),{key:old,keyId:source,context:{applicationId:app,ownerId,objectId}});
      const dec=(e,ownerId,objectId)=>openRotation(e,{key:next,keyId:target,context:{applicationId:a,ownerId,objectId}}).toString();
      const j1='1'.repeat(64),j2='2'.repeat(64);
      for(const app of [a,b]){
        await pool.query("INSERT INTO shared_auth_accounts(application_id,subject_id,status,created_at,updated_at) VALUES($1,$2,'active',1,1)",[app,subject]);
        for(const [j,status] of [[j1,'queued'],[j2,'processing']]){
          await pool.query("INSERT INTO shared_notification_jobs(application_id,job_id,idempotency_digest,channel,kind,rate_key,min_interval_ms,payload_envelope,status,max_attempts,available_at_ms,lease_token,lease_until_ms,created_at_ms,updated_at_ms) VALUES($1,$2,$2,'email','system',$2,0,$3,$4,3,1,$5,$6,1,7)",[app,j,enc(app,'notification-queue',j,'synthetic'),status,status==='processing'?'3'.repeat(64):null,status==='processing'?100:null]);
        }
        for(const channel of ['telegram','max'])for(const bot of ['123','456']){
          const col=channel==='telegram'?'chat':'user',attempt='4'.repeat(64),e=enc(app,subject,channel+':'+bot+':'+attempt,'123456');
          await pool.query(`INSERT INTO shared_${channel}_bindings(application_id,bot_id,subject_id,attempt_id,${col}_digest,${col}_envelope,linked_at) VALUES($1,$2,$3,$4,$4,$5,7)`,[app,bot,subject,attempt,e]);
          await pool.query(`INSERT INTO shared_${channel}_attempts(application_id,bot_id,subject_id,attempt_id,session_digest,issued_at,expires_at,window_started_at,issue_count,attempts_left,${col}_digest,${col}_envelope,code_digest) VALUES($1,$2,$3,$4,$4,1,601,1,1,5,$4,$5,$4)`,[app,bot,subject,attempt,e]);
        }
      }
      const input={kind:'queue',sourceKeyId:source,context:'worker',limit:1};
      await assert.rejects(rotate.runBatch({...input,context:'guest'}),/forbidden/);
      assert.deepEqual(await rotate.runBatch(input),{rotated:1,remaining:1});
      assert.deepEqual(await rotate.runBatch(input),{rotated:0,remaining:1});
      const job=(await pool.query('SELECT payload_envelope,status,updated_at_ms FROM shared_notification_jobs WHERE application_id=$1 AND job_id=$2',[a,j1])).rows[0];
      assert.equal(dec(job.payload_envelope,'notification-queue',j1),'synthetic');assert.equal(job.status,'queued');assert.equal(Number(job.updated_at_ms),7);
      await pool.query("UPDATE shared_notification_jobs SET status='retry',lease_token=NULL,lease_until_ms=NULL WHERE application_id=$1 AND job_id=$2",[a,j2]);
      assert.deepEqual(await rotate.runBatch(input),{rotated:1,remaining:0});
      assert.equal((await pool.query("SELECT payload_envelope->>'keyId' AS k FROM shared_notification_jobs WHERE application_id=$1 AND job_id=$2",[b,j1])).rows[0].k,source);
      for(const channel of ['telegram','max'])for(const type of ['bindings','attempts']){
        const col=channel==='telegram'?'chat':'user',table='shared_'+channel+'_'+type,kind=channel+'_'+type;
        assert.deepEqual(await rotate.runBatch({...input,kind,botId:'123'}),{rotated:1,remaining:0});
        const r=(await pool.query(`SELECT ${col}_envelope AS e,${col}_digest AS d FROM ${table} WHERE application_id=$1 AND bot_id='123' AND subject_id=$2`,[a,subject])).rows[0];
        assert.equal(dec(r.e,subject,channel+':123:'+'4'.repeat(64)),'123456');assert.equal(r.d,'4'.repeat(64));
        assert.equal(await rotate.countRemaining({...input,kind,botId:'456'}),1);
      }
    }
    {
      const a=app+'-domain-keys',b=a+'-other',ownerKey=Buffer.alloc(32,112),idemKey=Buffer.alloc(32,113),rateKey=Buffer.alloc(32,114);
      const cfg={store:createPostgresNotificationQueueStore(pool),applicationId:a,activeKeyId:'k1',getEncryptionKey:id=>id==='k1'?key:null,lookupKey:lookup,ownerLookupKey:ownerKey,idempotencyLookupKey:idemKey,rateLookupKey:rateKey,providerScopes:{email:'smtp-primary'},minIntervalMs:{email:1000}};
      const q=createNotificationQueue(cfg);
      const first=await q.enqueue({idempotencyKey:'event-1',ownerId:'owner-a',message:message('same@example.test','One')});
      const dup=await q.enqueue({idempotencyKey:'event-1',ownerId:'owner-a',message:message('same@example.test','One')});
      assert.equal(dup.jobId,first.jobId);assert.equal(dup.duplicate,true);
      await q.enqueue({idempotencyKey:'event-2',message:message('other@example.test','Two')});
      const d=(k,...parts)=>domainHmac('sha256',k).update(parts.join('\0')).digest('hex');
      const r=(await pool.query('SELECT owner_digest,idempotency_digest,rate_key FROM shared_notification_jobs WHERE application_id=$1 AND job_id=$2',[a,first.jobId])).rows[0];
      assert.deepEqual(r,{owner_digest:d(ownerKey,'notification-owner-v1',a,'owner-a'),idempotency_digest:d(idemKey,'notification-idempotency-v1',a,'event-1'),rate_key:d(rateKey,'notification-rate-v1',a,'smtp-primary','email','same@example.test')});
      const prefs=createNotificationPreferences({store:createPostgresNotificationPreferenceStore(pool),applicationId:a,lookupKey:ownerKey});
      await prefs.set({ownerId:'owner-a',key:'channel:email',enabled:true});
      await prefs.set({ownerId:'owner-b',key:'kind:reminder',enabled:true});
      assert.equal((await q.listHistory({ownerId:'owner-a'})).items.length,1);
      assert.equal((await q.listHistory({ownerId:'owner-b'})).items.length,0);
      const claimed=await q.claim();assert.ok(claimed);
      const foreign=createNotificationQueue({...cfg,applicationId:b});
      await foreign.enqueue({idempotencyKey:'event-1',ownerId:'foreign',message:message('foreign@example.test','Other')});
      const inventory=createNotificationLookupInventory({applicationId:a,ownerLookupKey:ownerKey,store:createPostgresNotificationLookupInventoryStore(pool),authorize:c=>c.context==='worker'});
      await assert.rejects(inventory.inspect({ownerIds:['owner-a'],context:'guest'}),/forbidden/);
      await assert.rejects(inventory.inspect({ownerIds:['owner-a','owner-a'],context:'worker'}),/Invalid owner inventory/);
      assert.deepEqual(await inventory.inspect({ownerIds:[],context:'worker'}),{jobs:2,processing:1,ownerless:1,preferences:2,owners:2,unknownOwners:2,rateBuckets:1});
      assert.equal((await inventory.inspect({ownerIds:['owner-a'],context:'worker'})).unknownOwners,1);
      assert.equal((await inventory.inspect({ownerIds:['owner-a','owner-b'],context:'worker'})).unknownOwners,0);
      const wrong=createNotificationLookupInventory({applicationId:a,ownerLookupKey:lookup,store:createPostgresNotificationLookupInventoryStore(pool),authorize:()=>true});
      assert.equal((await wrong.inspect({ownerIds:['owner-a','owner-b']})).unknownOwners,2);
      const newOwner=Buffer.alloc(32,115),store=createPostgresNotificationOwnerRotationStore(pool);
      let gate=false;
      const rotation=createNotificationOwnerRotation({applicationId:a,sourceKey:ownerKey,targetKey:newOwner,store,authorize:c=>c.context==='worker',canMaintain:()=>gate});
      const sw={ownerIds:['owner-a','owner-b'],expectedJobs:2,expectedPreferences:2,context:'worker'};
      await assert.rejects(rotation.switchOwners(sw),/maintenance barrier required/);
      gate=true;
      await assert.rejects(rotation.switchOwners({...sw,context:'guest'}),/forbidden/);
      await assert.rejects(rotation.switchOwners(sw),/processing jobs remain/);
      assert.equal(await q.acknowledge(claimed),true);
      assert.equal((await inventory.inspect({ownerIds:['owner-a','owner-b'],context:'worker'})).processing,0);
      await assert.rejects(rotation.switchOwners({...sw,expectedJobs:1}),/count mismatch/);
      await assert.rejects(rotation.switchOwners({...sw,ownerIds:['owner-a']}),/Unknown notification owner/);
      const before=(await pool.query('SELECT * FROM shared_notification_jobs WHERE application_id=$1 ORDER BY job_id',[a])).rows;
      assert.deepEqual(await rotation.switchOwners(sw),{movedJobs:1,movedPreferences:2,ownerlessJobs:1});
      const after=(await pool.query('SELECT * FROM shared_notification_jobs WHERE application_id=$1 ORDER BY job_id',[a])).rows;
      assert.deepEqual(after,before.map(j=>({...j,owner_digest:j.owner_digest===null?null:d(newOwner,'notification-owner-v1',a,'owner-a')})));
      const newQueue=createNotificationQueue({...cfg,ownerLookupKey:newOwner});
      const newPrefs=createNotificationPreferences({store:createPostgresNotificationPreferenceStore(pool),applicationId:a,lookupKey:newOwner});
      assert.equal((await newQueue.listHistory({ownerId:'owner-a'})).items.length,1);
      assert.equal((await q.listHistory({ownerId:'owner-a'})).items.length,0);
      assert.equal((await newPrefs.get('owner-a'))['channel:email'],true);
      assert.equal((await newPrefs.get('owner-b'))['kind:reminder'],true);
      assert.equal((await newQueue.enqueue({idempotencyKey:'event-1',ownerId:'owner-a',message:message('same@example.test','One')})).jobId,first.jobId);
      assert.equal((await foreign.listHistory({ownerId:'foreign'})).items.length,1);
      await assert.rejects(rotation.switchOwners(sw),/Unknown notification owner/);
      const reverse=createNotificationOwnerRotation({applicationId:a,sourceKey:newOwner,targetKey:ownerKey,store,authorize:()=>true,canMaintain:()=>true});
      assert.deepEqual(await reverse.switchOwners(sw),{movedJobs:1,movedPreferences:2,ownerlessJobs:1});
      assert.deepEqual((await pool.query('SELECT * FROM shared_notification_jobs WHERE application_id=$1 ORDER BY job_id',[a])).rows,before);
      assert.equal((await prefs.get('owner-b'))['kind:reminder'],true);
      let maintenance=false;
      const mc={applicationId:a,sourceKey:ownerKey,targetKey:newOwner,store:createPostgresNotificationOwnerMigrationStore(pool),authorize:c=>c.context==='worker',canMaintain:()=>maintenance};
      const migration=createNotificationOwnerMigration(mc),op={context:'worker'};
      await assert.rejects(migration.begin(op),/maintenance barrier required/);
      maintenance=true;
      await assert.rejects(migration.begin({context:'guest'}),/forbidden/);
      assert.equal((await migration.begin(op)).state,'staging');
      await assert.rejects(q.claim(),/migration blocked/);
      await assert.rejects(q.listHistory({ownerId:'owner-a'}),/migration blocked/);
      await assert.rejects(prefs.get('owner-b'),/migration blocked/);
      await assert.rejects(prefs.set({ownerId:'owner-b',key:'kind:reminder',enabled:false}),/migration blocked/);
      await assert.rejects(createPostgresAccountCleanupStore(pool).remaining({applicationId:a,subjectId:'owner-a',requestId:'f'.repeat(64),ownerDigest:r.owner_digest}),/migration blocked/);
      await assert.rejects(rotation.switchOwners(sw),/persistent notification owner migration/);
      await migration.stage({...op,ownerIds:['owner-a']});
      await assert.rejects(migration.seal(op),/Unknown notification owner/);
      await migration.stage({...op,ownerIds:['owner-b']});
      await migration.stage({...op,ownerIds:['owner-a']});
      assert.deepEqual(await migration.seal(op),{state:'running',jobs:2,ownedJobs:1,preferences:2,movedJobs:0,movedPreferences:0});
      await assert.rejects(migration.finish(op),/incomplete/);
      const batch=await migration.runBatch({...op,limit:1});assert.equal(batch.batchMoved,1);
      const resumed=createNotificationOwnerMigration(mc);
      assert.equal((await resumed.status(op)).movedJobs+(await resumed.status(op)).movedPreferences,1);
      for(let i=0;i<5;i++){if(!(await resumed.runBatch({...op,limit:1})).hasMapping)break;}
      assert.deepEqual(await resumed.finish(op),{state:'done',jobs:2,ownedJobs:1,preferences:2,movedJobs:1,movedPreferences:2});
      await assert.rejects(q.listHistory({ownerId:'owner-a'}),/key mismatch/);
      await assert.rejects(q.enqueue({idempotencyKey:'obsolete',message:message('same@example.test','Old')}),/key mismatch/);
      await assert.rejects(prefs.get('owner-b'),/key mismatch/);
      assert.equal((await newQueue.listHistory({ownerId:'owner-a'})).items.length,1);
      assert.equal((await newPrefs.get('owner-b'))['kind:reminder'],true);
      assert.equal((await newQueue.enqueue({idempotencyKey:'event-1',ownerId:'owner-a',message:message('same@example.test','One')})).jobId,first.jobId);
      assert.deepEqual((await pool.query('SELECT * FROM shared_notification_jobs WHERE application_id=$1 ORDER BY job_id',[a])).rows,after);
      assert.equal((await foreign.listHistory({ownerId:'foreign'})).items.length,1);
      assert.equal((await pool.query('SELECT count(*) AS n FROM shared_notification_owner_rotation_map WHERE application_id=$1',[a])).rows[0].n,'0');
      await assert.rejects(resumed.begin(op),/campaign mismatch/);

    }

    {
      const a=app+'-idem-rotation',b=a+'-other',oldKey=Buffer.alloc(32,121),nextKey=Buffer.alloc(32,122),third=Buffer.alloc(32,123);
      const cfg={store:createPostgresNotificationQueueStore(pool),applicationId:a,activeKeyId:'k1',getEncryptionKey:()=>key,lookupKey:lookup,idempotencyLookupKey:oldKey,providerScopes:{email:'smtp'},minIntervalMs:{email:0}};
      const old=createNotificationQueue(cfg),newOnly=createNotificationQueue({...cfg,idempotencyLookupKey:nextKey});
      const dual=createNotificationQueue({...cfg,idempotencyLookupKey:nextKey,previousIdempotencyLookupKey:oldKey});
      const event=k=>({idempotencyKey:k,ownerId:'owner',message:message('same@example.test','Idempotency')});
      const first=await old.enqueue(event('old-event'));
      // Simulate a job persisted before migration 024.
      await pool.query('UPDATE shared_notification_jobs SET idempotency_key_tag=NULL WHERE application_id=$1 AND job_id=$2',[a,first.jobId]);
      const second=await old.enqueue(event('tagged-event'));
      const foreign=createNotificationQueue({...cfg,applicationId:b});
      const outside=await foreign.enqueue(event('old-event'));
      let maintain=false,replay=false;
      const rc={applicationId:a,sourceKey:oldKey,targetKey:nextKey,store:createPostgresIdempotencyRotationStore(pool),authorize:c=>c.context==='worker',canMaintain:()=>maintain,canRetire:()=>replay};
      const rot=createIdempotencyRotation(rc),op={context:'worker'};
      await assert.rejects(dual.enqueue(event('old-event')),/transition not configured/);
      await assert.rejects(rot.begin(op),/maintenance barrier required/);
      maintain=true;
      await assert.rejects(rot.begin({context:'guest'}),/forbidden/);
      await assert.rejects(createIdempotencyRotation({...rc,sourceKey:third}).begin(op),/Unexpected idempotency job key/);
      assert.deepEqual(await rot.begin(op),{state:'transition',remaining:2});
      await assert.rejects(rot.begin(op),/campaign mismatch/);
      await assert.rejects(old.enqueue(event('old-event')),/key mismatch/);
      await assert.rejects(newOnly.enqueue(event('old-event')),/key mismatch/);
      assert.equal((await dual.enqueue(event('old-event'))).jobId,first.jobId);
      assert.equal((await dual.enqueue(event('tagged-event'))).jobId,second.jobId);
      const concurrent=await Promise.all(Array.from({length:4},()=>dual.enqueue(event('fresh-event'))));
      assert.equal(new Set(concurrent.map(x=>x.jobId)).size,1);assert.equal(concurrent.filter(x=>!x.duplicate).length,1);
      const fresh=concurrent[0];
      assert.deepEqual(await rot.status(op),{state:'transition',remaining:2});
      await assert.rejects(rot.finish(op),/replay barrier required/);
      replay=true;
      await assert.rejects(rot.finish(op),/Legacy idempotency jobs remain/);
      // Simulate authorized retention after the upstream replay horizon, not production deletion.
      await pool.query('DELETE FROM shared_notification_jobs WHERE application_id=$1 AND job_id IN ($2,$3)',[a,first.jobId,second.jobId]);
      assert.deepEqual(await rot.finish(op),{state:'done',remaining:0});
      await assert.rejects(dual.enqueue(event('fresh-event')),/key mismatch/);
      await assert.rejects(old.enqueue(event('fresh-event')),/key mismatch/);
      assert.equal((await newOnly.enqueue(event('fresh-event'))).jobId,fresh.jobId);
      assert.equal((await foreign.enqueue(event('old-event'))).jobId,outside.jobId);
      assert.deepEqual(await createIdempotencyRotation({...rc,sourceKey:nextKey,targetKey:third}).begin(op),{state:'transition',remaining:1});
    }

    {
      const a=app+'-rate-rotation',b=a+'-other',oldKey=Buffer.alloc(32,124),nextKey=Buffer.alloc(32,125),third=Buffer.alloc(32,126);
      const cfg={store:createPostgresNotificationQueueStore(pool),applicationId:a,activeKeyId:'k1',getEncryptionKey:()=>key,lookupKey:lookup,rateLookupKey:oldKey,providerScopes:{email:'smtp'},minIntervalMs:{email:60000}};
      const old=createNotificationQueue(cfg),next=createNotificationQueue({...cfg,rateLookupKey:nextKey}),foreign=createNotificationQueue({...cfg,applicationId:b});
      const event=k=>({idempotencyKey:k,ownerId:'owner',message:message('same@example.test','Rate rotation')});
      const first=await old.enqueue(event('old-event'));
      await foreign.enqueue(event('foreign-event'));const outside=await foreign.claim();assert.ok(outside);
      let maintain=false;
      const rc={applicationId:a,sourceKey:oldKey,targetKey:nextKey,store:createPostgresRateKeyRotationStore(pool),authorize:c=>c.context==='worker',canMaintain:()=>maintain};
      const rot=createRateKeyRotation(rc),op={context:'worker'};
      await assert.rejects(rot.status({context:'guest'}),/forbidden/);
      assert.deepEqual(await rot.status(op),{state:'unregistered',pendingJobs:1,activeBuckets:0});
      await assert.rejects(rot.switchKey(op),/maintenance barrier required/);
      maintain=true;
      await assert.rejects(rot.switchKey(op),/pending jobs remain/);
      const claimed=await old.claim();assert.equal(claimed.jobId,first.jobId);
      await assert.rejects(rot.switchKey(op),/pending jobs remain/);
      assert.equal(await old.acknowledge(claimed),true);
      // Deterministic simulated future bucket; no real sleeping or production changes.
      await pool.query('UPDATE shared_notification_rate_limits SET next_allowed_at_ms=9007199254740000 WHERE application_id=$1',[a]);
      assert.deepEqual(await rot.status(op),{state:'unregistered',pendingJobs:0,activeBuckets:1});
      await assert.rejects(rot.switchKey(op),/active buckets remain/);
      await pool.query('UPDATE shared_notification_rate_limits SET next_allowed_at_ms=0 WHERE application_id=$1',[a]);
      const before=(await pool.query('SELECT * FROM shared_notification_jobs WHERE application_id=$1',[a])).rows;
      assert.deepEqual(await rot.switchKey(op),{state:'target',pendingJobs:0,activeBuckets:0});
      await assert.rejects(old.enqueue(event('new-event')),/rate key mismatch/);
      await assert.rejects(old.claim(),/rate key mismatch/);
      assert.equal((await next.enqueue(event('old-event'))).jobId,first.jobId);
      assert.deepEqual((await pool.query('SELECT * FROM shared_notification_jobs WHERE application_id=$1',[a])).rows,before);
      assert.equal((await old.listHistory({ownerId:'owner'})).items.length,1);
      const fresh=await next.enqueue(event('new-event'));
      const delivered=await next.claim();assert.equal(delivered.jobId,fresh.jobId);
      assert.equal(await next.acknowledge(delivered),true);
      const keys=(await pool.query('SELECT rate_key FROM shared_notification_jobs WHERE application_id=$1',[a])).rows;
      assert.equal(new Set(keys.map(r=>r.rate_key)).size,2);
      assert.equal((await foreign.listHistory({ownerId:'owner'})).items.length,1);
      await assert.rejects(rot.switchKey(op),/campaign mismatch/);
      const again=createRateKeyRotation({...rc,sourceKey:nextKey,targetKey:third});
      await assert.rejects(again.switchKey(op),/active buckets remain/);
      await pool.query('UPDATE shared_notification_rate_limits SET next_allowed_at_ms=0 WHERE application_id=$1',[a]);
      assert.deepEqual(await again.switchKey(op),{state:'target',pendingJobs:0,activeBuckets:0});
      await assert.rejects(next.claim(),/rate key mismatch/);
      assert.equal(await foreign.acknowledge(outside),true);
    }

  }finally{await pool.end();}
});

test('v0.1.0 pilot: notification queue survives reconstruction and isolates applications',async()=>{
 if(!process.env.TEST_PG_URL)throw Error('TEST_PG_URL required');
 const pool=new pg.Pool({connectionString:process.env.TEST_PG_URL});
 const app='pilot-notify-'+randomUUID(),key=Buffer.alloc(32,42),lookup=Buffer.alloc(32,43);
 const queue=applicationId=>createNotificationQueue({store:createPostgresNotificationQueueStore(pool),applicationId,activeKeyId:'pilot-key',getEncryptionKey:id=>id==='pilot-key'?key:null,lookupKey:lookup,providerScopes:{email:'pilot-smtp'},minIntervalMs:{email:1000}});
 const service=createNotificationService({applicationName:'Pilot',transports:{}});
 const input={idempotencyKey:'pilot-event',ownerId:'synthetic-owner',message:service.prepare({channel:'email',to:'pilot@example.invalid',kind:'password_changed'})};
 try{
  const first=await queue(app).enqueue(input);
  const restarted=queue(app);
  const duplicate=await restarted.enqueue(input);
  assert.equal(duplicate.duplicate,true);
  assert.equal(duplicate.jobId,first.jobId);
  assert.equal(await queue(app+'-other').claim(),null);
  const messages=[];
  const worker=createNotificationWorker({queue:restarted,transports:{email:async m=>{messages.push(m);return true;}}});
  assert.equal((await worker.runOnce()).status,'sent');
  assert.equal(messages.length,1);
  assert.equal(messages[0].destination,'pilot@example.invalid');
  assert.deepEqual(await worker.runOnce(),{processed:false});
  const history=await queue(app).listHistory({ownerId:'synthetic-owner'});
  assert.equal(history.items.length,1);
  assert.equal(history.items[0].jobId,first.jobId);
  assert.equal(history.items[0].status,'sent');
 }finally{
  try{await pool.query('DELETE FROM shared_notification_jobs WHERE application_id=$1',[app]);await pool.query('DELETE FROM shared_notification_rate_limits WHERE application_id=$1',[app]);}
  finally{key.fill(0);lookup.fill(0);await pool.end();}
 }
});
