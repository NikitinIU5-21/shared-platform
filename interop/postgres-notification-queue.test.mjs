import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {createNotificationService} from '../packages/notification-core/index.js';
import {createNotificationQueue} from '../packages/notification-core/queue.js';
import {createPostgresNotificationQueueStore} from '../packages/notification-core/postgres-queue-store.js';

test('PostgreSQL notification queue is durable, encrypted, idempotent and rate-limited',async()=>{
  if(!process.env.TEST_PG_URL)throw Error('TEST_PG_URL required');
  const pool=new pg.Pool({connectionString:process.env.TEST_PG_URL});
  try{
    const exists=await pool.query("SELECT to_regclass('public.shared_notification_jobs') AS jobs,to_regclass('public.shared_notification_rate_limits') AS rates");
    if(!exists.rows[0].jobs||!exists.rows[0].rates)
      await pool.query(await readFile(new URL('../database/postgresql/006_notification_queue.sql',import.meta.url),'utf8'));
    const app='queue-it-'+randomUUID(),key=Buffer.alloc(32,0x33),lookup=Buffer.alloc(32,0x44);
    const queue=createNotificationQueue({store:createPostgresNotificationQueueStore(pool),applicationId:app,activeKeyId:'k1',
      getEncryptionKey:id=>id==='k1'?key:null,lookupKey:lookup,providerScopes:{email:'smtp-primary',webpush:'webpush-primary'},minIntervalMs:{email:1000,webpush:500}});
    const service=createNotificationService({applicationName:'Queue Test',transports:{},locale:'ru'});
    const message=(to,title)=>service.prepare({channel:'email',to,kind:'reminder',data:{title,body:'Тренировка завтра в 10:00'}});
    const first=await queue.enqueue({idempotencyKey:'event-1',message:message('same@example.test','One')});
    const duplicate=await queue.enqueue({idempotencyKey:'event-1',message:message('same@example.test','One')});
    const second=await queue.enqueue({idempotencyKey:'event-2',message:message('same@example.test','Two')});
    const other=await queue.enqueue({idempotencyKey:'event-3',message:message('other@example.test','Other')});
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
    const pushMessage={channel:'webpush',destination:'b'.repeat(64),subject:'MySportDiary',body:'Workout reminder',kind:'reminder'};
    const pushJob=await queue.enqueue({idempotencyKey:'webpush-event-1',message:pushMessage});
    await pool.query('UPDATE shared_notification_jobs SET available_at_ms=0 WHERE application_id=$1 AND job_id=$2',[app,pushJob.jobId]);
    const pushClaim=await queue.claim();assert.equal(pushClaim.jobId,pushJob.jobId);assert.equal(pushClaim.message.channel,'webpush');
    assert.equal(pushClaim.message.destination,'b'.repeat(64));assert.equal(await queue.acknowledge(pushClaim),true);
    await assert.rejects(queue.enqueue({idempotencyKey:'webpush-invalid',message:{...pushMessage,destination:'https://push.example.test/endpoint'}}));
  }finally{await pool.end();}
});
