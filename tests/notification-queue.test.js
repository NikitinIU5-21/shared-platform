import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createNotificationService} from '@nikitiniu5-21/notification-core';
import {createNotificationQueue,createNotificationWorker} from '@nikitiniu5-21/notification-core/queue';

class MemoryQueueStore{
  constructor(){this.now=1000000;this.jobs=new Map();this.idempotency=new Map();this.rates=new Map();this.sequence=0;}
  async enqueue(c){
    const old=this.idempotency.get(c.idempotencyDigest);
    if(old){const j=this.jobs.get(old);return {queued:true,duplicate:true,jobId:old,status:j.status};}
    const job={...c,status:'queued',attempts:0,availableAt:this.now,leaseToken:null,leaseUntil:null,sequence:++this.sequence};
    this.jobs.set(c.jobId,job);this.idempotency.set(c.idempotencyDigest,c.jobId);
    return {queued:true,duplicate:false,jobId:c.jobId,status:'queued'};
  }
  async claim({applicationId,leaseSeconds}){
    for(const job of [...this.jobs.values()].filter(j=>j.applicationId===applicationId).sort((a,b)=>a.availableAt-b.availableAt||a.sequence-b.sequence)){
      if(job.status==='processing'&&job.leaseUntil<=this.now){
        if(job.attempts>=job.maxAttempts){job.status='failed';job.leaseToken=null;job.leaseUntil=null;continue;}
      }
      if(!['queued','retry'].includes(job.status)&&!(job.status==='processing'&&job.leaseUntil<=this.now))continue;
      if(job.availableAt>this.now||job.attempts>=job.maxAttempts)continue;
      const next=this.rates.get(job.rateKey)||0;
      if(next>this.now){if(job.status==='processing')job.status='retry';job.availableAt=next;job.leaseToken=null;job.leaseUntil=null;continue;}
      this.rates.set(job.rateKey,this.now+job.minIntervalMs);
      job.status='processing';job.attempts++;job.leaseToken='lease-'+job.jobId;job.leaseUntil=this.now+leaseSeconds*1000;
      return {jobId:job.jobId,envelope:job.envelope,attempts:job.attempts,leaseToken:job.leaseToken};
    }
    return null;
  }
  async acknowledge(c){const j=this.jobs.get(c.jobId);if(!j||j.status!=='processing'||j.leaseToken!==c.leaseToken)return false;j.status='sent';j.leaseToken=null;j.leaseUntil=null;return true;}
  async retry(c){const j=this.jobs.get(c.jobId);if(!j||j.status!=='processing'||j.leaseToken!==c.leaseToken)return false;j.status=j.attempts<j.maxAttempts?'retry':'failed';j.availableAt=this.now+c.delaySeconds*1000;j.lastError=c.errorCode;j.leaseToken=null;j.leaseUntil=null;return true;}
  async fail(c){const j=this.jobs.get(c.jobId);if(!j||j.status!=='processing'||j.leaseToken!==c.leaseToken)return false;j.status='failed';j.lastError=c.errorCode;j.leaseToken=null;j.leaseUntil=null;return true;}
}
const key=Buffer.alloc(32,0x33),lookupKey=Buffer.alloc(32,0x44);
function fixture(interval=500){
  const store=new MemoryQueueStore();
  const queue=createNotificationQueue({store,applicationId:'demo-app',activeKeyId:'k1',getEncryptionKey:id=>id==='k1'?key:null,
    lookupKey,providerScopes:{email:'smtp-primary'},minIntervalMs:{email:interval}});
  const service=createNotificationService({applicationName:'Demo',transports:{},locale:'ru',now:()=>1000});
  const message=(to,title='Reminder')=>service.prepare({channel:'email',to,kind:'reminder',data:{title,body:'Тренировка завтра в 10:00'}});
  return {store,queue,service,message};
}
test('queue persists encrypted messages and deduplicates by idempotency key',async()=>{
  const {store,queue,message}=fixture(0),m=message('first@example.test');
  const first=await queue.enqueue({idempotencyKey:'event-100',message:m});
  const duplicate=await queue.enqueue({idempotencyKey:'event-100',message:m});
  assert.equal(first.queued,true);assert.equal(first.duplicate,false);
  assert.equal(duplicate.duplicate,true);assert.equal(duplicate.jobId,first.jobId);
  const stored=store.jobs.get(first.jobId);
  assert.equal(stored.status,'queued');
  const encoded=JSON.stringify(stored.envelope);
  assert.equal(encoded.includes('first@example.test'),false);
  assert.equal(encoded.includes('Тренировка завтра'),false);
  const claim=await queue.claim();
  assert.equal(claim.message.destination,'first@example.test');
  assert.equal(claim.message.body,'Тренировка завтра в 10:00');
  assert.equal(await queue.acknowledge(claim),true);
  assert.equal(store.jobs.get(first.jobId).status,'sent');
});
test('queue rate-limits each provider recipient and does not block other recipients',async()=>{
  const {store,queue,message}=fixture(500);
  const a=await queue.enqueue({idempotencyKey:'same-1',message:message('same@example.test','One')});
  const b=await queue.enqueue({idempotencyKey:'same-2',message:message('same@example.test','Two')});
  const c=await queue.enqueue({idempotencyKey:'other-1',message:message('other@example.test','Other')});
  const first=await queue.claim();assert.equal(first.jobId,a.jobId);
  const other=await queue.claim();assert.equal(other.jobId,c.jobId);
  await queue.acknowledge(first);await queue.acknowledge(other);
  assert.equal(await queue.claim(),null);
  store.now+=500;
  const second=await queue.claim();assert.equal(second.jobId,b.jobId);
  assert.equal(second.message.subject,'Demo: Two');
});
test('worker retries only explicit retryable failures and completes delivery',async()=>{
  const {store,queue,message}=fixture(0);
  const item=await queue.enqueue({idempotencyKey:'retry-event',message:message('retry@example.test')});
  let calls=0;
  const worker=createNotificationWorker({queue,transports:{email:async()=>++calls===1?{accepted:false,retryable:true,code:'provider_busy',retryAfterSeconds:5}:true}});
  const first=await worker.runOnce();assert.equal(first.status,'retry');
  assert.equal(store.jobs.get(item.jobId).status,'retry');
  assert.equal(await worker.runOnce().then(x=>x.processed),false);
  store.now+=5000;
  const second=await worker.runOnce();assert.equal(second.status,'sent');
  assert.equal(store.jobs.get(item.jobId).attempts,2);
});
test('worker treats ambiguous boolean failures as terminal and never queues verification codes',async()=>{
  const {store,queue,service,message}=fixture(0);
  const item=await queue.enqueue({idempotencyKey:'terminal-event',message:message('terminal@example.test')});
  const worker=createNotificationWorker({queue,transports:{email:async()=>false}});
  assert.equal((await worker.runOnce()).status,'failed');
  assert.equal(store.jobs.get(item.jobId).status,'failed');
  const verification=service.prepare({channel:'email',to:'secret@example.test',kind:'contact_verification',data:{code:'001234',expiresAt:1600}});
  await assert.rejects(queue.enqueue({idempotencyKey:'verification-secret',message:verification}),TypeError);
});
test('queue rejects invalid channel destinations and unsafe retry metadata',async()=>{
  const {queue,message}=fixture();
  await assert.rejects(queue.enqueue({idempotencyKey:'bad',message:{...message('valid@example.test'),destination:'@handle'}}),TypeError);
  const job=await queue.enqueue({idempotencyKey:'valid',message:message('valid@example.test')});
  const claim=await queue.claim();
  await assert.rejects(queue.retry(claim,{errorCode:'UPSTREAM SECRET',delaySeconds:5}),TypeError);
  assert.equal(job.queued,true);
});
