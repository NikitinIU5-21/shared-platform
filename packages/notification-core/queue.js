import {createHmac,randomBytes} from 'node:crypto';
import {encryptBytes,decryptBytes} from '@nikitiniu5-21/security-core';
const channels=new Set(['email','phone','telegram','max','webpush']);
const kinds=new Set(['password_changed','reminder','system']);
const ascii=v=>typeof v==='string'&&v.length>0&&v.length<=256&&!/[^\x21-\x7e]/.test(v);
function plain(v,max,multi=false){return typeof v==='string'&&v.trim()!==''&&Buffer.byteLength(v)<=max&&Buffer.from(v).toString('utf8')===v&&!(multi?/[\x00-\x09\x0b-\x1f\x7f]/:/[\x00-\x1f\x7f]/).test(v);}
function validDestination(channel,v){
  if(!plain(v,254))return false;
  if(channel==='email')return /^[\x21-\x7e]+@[\x21-\x7e]+\.[\x21-\x7e]+$/.test(v)&&v.split('@').length===2&&!/\s/.test(v);
  if(channel==='phone')return /^\+[1-9][0-9]{7,14}$/.test(v);
  if(channel==='webpush')return /^[a-f0-9]{64}$/.test(v);
  return /^[1-9][0-9]{0,15}$/.test(v)&&!/[^0-9]/.test(v)&&Number(v)<=4503599627370495;
}
function validateMessage(m){
  if(!m||!channels.has(m.channel)||!kinds.has(m.kind)||!validDestination(m.channel,m.destination)||!plain(m.subject,256)||!plain(m.body,4096,true))
    throw new TypeError('Invalid queued notification');
  if([...m.subject].length>256||[...m.body].length>4096)throw new TypeError('Invalid queued notification length');
  return {channel:m.channel,destination:m.destination,subject:m.subject,body:m.body,kind:m.kind};
}
function digest(key,parts){return createHmac('sha256',key).update(parts.join('\0')).digest('hex');}
function safeCode(v){if(typeof v!=='string'||!/^[a-z0-9_]{1,64}$/.test(v))throw new TypeError('Invalid notification error code');return v;}
function decodeHistoryCursor(cursor){
  if(cursor===undefined||cursor===null)return null;
  if(!ascii(cursor)||cursor.length>160||!/^[A-Za-z0-9_-]+$/.test(cursor))throw new TypeError('Invalid notification history cursor');
  const raw=Buffer.from(cursor,'base64url').toString('utf8');
  if(Buffer.from(raw,'utf8').toString('base64url')!==cursor)throw new TypeError('Invalid notification history cursor');
  const match=/^([0-9]{1,16}):([a-f0-9]{64})$/.exec(raw),createdAtMs=Number(match?.[1]);
  if(!match||!Number.isSafeInteger(createdAtMs)||createdAtMs<0)throw new TypeError('Invalid notification history cursor');
  return {beforeCreatedAtMs:createdAtMs,beforeJobId:match[2]};
}
function encodeHistoryCursor(item){return Buffer.from(`${item.createdAtMs}:${item.jobId}`,'utf8').toString('base64url');}
export function createNotificationQueue({store,applicationId,activeKeyId,getEncryptionKey,lookupKey,ownerLookupKey=lookupKey,idempotencyLookupKey=lookupKey,previousIdempotencyLookupKey=null,rateLookupKey=lookupKey,providerScopes,minIntervalMs={email:0,phone:1000,telegram:1000,max:500,webpush:500},maxAttempts=5}){
  if(!store||!['enqueue','claim','acknowledge','retry','fail','listHistory','pruneHistory'].every(k=>typeof store[k]==='function')||!ascii(applicationId)||!ascii(activeKeyId)||
    typeof getEncryptionKey!=='function'||!Buffer.isBuffer(lookupKey)||lookupKey.length!==32||!providerScopes||typeof providerScopes!=='object'||
    !Number.isInteger(maxAttempts)||maxAttempts<1||maxAttempts>10)throw new TypeError('Invalid notification queue configuration');
  if(![ownerLookupKey,idempotencyLookupKey,rateLookupKey].every(k=>Buffer.isBuffer(k)&&k.length===32))throw new TypeError('Invalid notification domain key');
  const ownerKey=Buffer.from(ownerLookupKey),idemKey=Buffer.from(idempotencyLookupKey),rateKeyMaterial=Buffer.from(rateLookupKey);
  if(previousIdempotencyLookupKey!==null&&(!Buffer.isBuffer(previousIdempotencyLookupKey)||previousIdempotencyLookupKey.length!==32||previousIdempotencyLookupKey.equals(idemKey)))throw new TypeError('Invalid previous idempotency key');
  const previous=previousIdempotencyLookupKey===null?null:Buffer.from(previousIdempotencyLookupKey);
  const idemTag=k=>digest(k,['notification-idempotency-key-v1',applicationId]);
  const idempotencyKeyTag=idemTag(idemKey),previousIdempotencyKeyTag=previous?idemTag(previous):null;
  const rateKeyTag=digest(rateKeyMaterial,['notification-rate-key-v1',applicationId]);
  const ownerKeyTag=digest(ownerKey,['notification-owner-key-v1',applicationId]);
  const scopes={},intervals={};
  for(const channel of channels){
    if(providerScopes[channel]!==undefined){if(!ascii(providerScopes[channel]))throw new TypeError('Invalid notification provider scope');scopes[channel]=providerScopes[channel];}
    const interval=minIntervalMs[channel]??0;
    if(!Number.isInteger(interval)||interval<0||interval>60000)throw new TypeError('Invalid notification rate interval');
    intervals[channel]=interval;
  }
  function context(jobId){return {applicationId,ownerId:'notification-queue',objectId:jobId};}
  function keyFor(id){const key=getEncryptionKey(id);if(!Buffer.isBuffer(key)||key.length!==32)throw new TypeError('Invalid notification encryption key');return key;}
  async function enqueue({idempotencyKey,message,ownerId}={}){
    if(!ascii(idempotencyKey)||idempotencyKey.length>128)throw new TypeError('Invalid notification idempotency key');
    if(ownerId!==undefined&&ownerId!==null&&!ascii(ownerId))throw new TypeError('Invalid notification history owner');
    const clean=validateMessage(message),providerScope=scopes[clean.channel];
    if(!providerScope)throw new TypeError('Notification channel is not configured');
    const jobId=randomBytes(32).toString('hex');
    const envelope=encryptBytes(Buffer.from(JSON.stringify(clean),'utf8'),{key:keyFor(activeKeyId),keyId:activeKeyId,context:context(jobId)});
    const idempotencyDigest=digest(idemKey,['notification-idempotency-v1',applicationId,idempotencyKey]);
    const ownerDigest=ownerId==null?null:digest(ownerKey,['notification-owner-v1',applicationId,ownerId]);
    const rateKey=digest(rateKeyMaterial,['notification-rate-v1',applicationId,providerScope,clean.channel,clean.destination]);
    return store.enqueue({applicationId,ownerKeyTag,rateKeyTag,jobId,idempotencyDigest,idempotencyKeyTag,previousIdempotencyKeyTag,previousIdempotencyDigest:previous?digest(previous,['notification-idempotency-v1',applicationId,idempotencyKey]):null,ownerDigest,channel:clean.channel,kind:clean.kind,rateKey,minIntervalMs:intervals[clean.channel],envelope,maxAttempts});
  }
  async function claim({leaseSeconds=60}={}){
    if(!Number.isInteger(leaseSeconds)||leaseSeconds<10||leaseSeconds>300)throw new TypeError('Invalid notification lease');
    const row=await store.claim({applicationId,ownerKeyTag,rateKeyTag,leaseSeconds});if(!row)return null;
    try{
      const payload=JSON.parse(decryptBytes(row.envelope,{key:keyFor(row.envelope.keyId),keyId:row.envelope.keyId,context:context(row.jobId)}).toString('utf8'));
      return {applicationId,ownerDigest:row.ownerDigest??null,jobId:row.jobId,leaseToken:row.leaseToken,attempts:row.attempts,message:validateMessage(payload)};
    }catch{await store.fail({applicationId,jobId:row.jobId,leaseToken:row.leaseToken,errorCode:'invalid_payload'});return null;}
  }
  async function acknowledge(claimed){if(!claimed||!ascii(claimed.jobId)||!ascii(claimed.leaseToken))return false;return store.acknowledge({applicationId,jobId:claimed.jobId,leaseToken:claimed.leaseToken});}
  async function retry(claimed,{errorCode='temporary_failure',delaySeconds=30}={}){
    if(!claimed||!ascii(claimed.jobId)||!ascii(claimed.leaseToken)||!Number.isInteger(delaySeconds)||delaySeconds<1||delaySeconds>3600)throw new TypeError('Invalid notification retry');
    return store.retry({applicationId,jobId:claimed.jobId,leaseToken:claimed.leaseToken,errorCode:safeCode(errorCode),delaySeconds});
  }
  async function fail(claimed,{errorCode='delivery_failed'}={}){
    if(!claimed||!ascii(claimed.jobId)||!ascii(claimed.leaseToken))throw new TypeError('Invalid notification failure');
    return store.fail({applicationId,jobId:claimed.jobId,leaseToken:claimed.leaseToken,errorCode:safeCode(errorCode)});
  }
  async function listHistory({ownerId,limit=20,cursor}={}){
    if(!ascii(ownerId)||!Number.isInteger(limit)||limit<1||limit>100)throw new TypeError('Invalid notification history query');
    const before=decodeHistoryCursor(cursor);
    const rows=await store.listHistory({applicationId,ownerKeyTag,ownerDigest:digest(ownerKey,['notification-owner-v1',applicationId,ownerId]),limit:limit+1,...(before||{})});
    const hasMore=rows.length>limit;
    const items=rows.slice(0,limit).map(r=>({
      jobId:r.job_id,channel:r.channel,kind:r.kind,status:r.status,
      attempts:Number(r.attempts),maxAttempts:Number(r.max_attempts),
      lastErrorCode:r.last_error_code??null,
      createdAtMs:Number(r.created_at_ms),updatedAtMs:Number(r.updated_at_ms),
      sentAtMs:r.sent_at_ms===null?null:Number(r.sent_at_ms)
    }));
    return {items,nextCursor:hasMore?encodeHistoryCursor(items[items.length-1]):null};
  }
  async function pruneHistory({beforeMs,limit=500}={}){
    if(!Number.isSafeInteger(beforeMs)||beforeMs<=0||!Number.isInteger(limit)||limit<1||limit>5000)throw new TypeError('Invalid notification history retention request');
    return store.pruneHistory({applicationId,ownerKeyTag,beforeMs,limit});
  }
  return {enqueue,claim,acknowledge,retry,fail,listHistory,pruneHistory};
}
export function createNotificationWorker({queue,transports,preferences=null}){
  if(!queue||!['claim','acknowledge','retry','fail'].every(k=>typeof queue[k]==='function')||!transports||typeof transports!=='object')throw new TypeError('Invalid notification worker');
  if(preferences!==null&&typeof preferences.allows!=='function')throw new TypeError('Invalid notification preferences');
  for(const [channel,send] of Object.entries(transports))if(!channels.has(channel)||typeof send!=='function')throw new TypeError('Invalid notification worker transport');
  return {async runOnce(){
    const job=await queue.claim();if(!job)return {processed:false};
    const send=transports[job.message.channel];
    if(!send){await queue.fail(job,{errorCode:'channel_disabled'});return {processed:true,jobId:job.jobId,status:'failed'};}
    if(preferences!==null&&job.message.kind!=='password_changed'){
      let allowed;try{allowed=await preferences.allows(job);}catch{
        const ok=await queue.retry(job,{errorCode:'preferences_unavailable',delaySeconds:30});
        return {processed:true,jobId:job.jobId,status:ok?'retry':'lease_lost'};
      }
      if(allowed!==true){const ok=await queue.fail(job,{errorCode:'preferences_disabled'});return {processed:true,jobId:job.jobId,status:ok?'failed':'lease_lost'};}
    }
    let result=false;try{result=await send(job.message);}catch{result=false;}
    if(result===true||result?.accepted===true){const ok=await queue.acknowledge(job);return {processed:true,jobId:job.jobId,status:ok?'sent':'lease_lost'};}
    if(result&&result.retryable===true){
      const delay=Number.isInteger(result.retryAfterSeconds)&&result.retryAfterSeconds>=1&&result.retryAfterSeconds<=3600?result.retryAfterSeconds:30;
      const code=typeof result.code==='string'&&/^[a-z0-9_]{1,64}$/.test(result.code)?result.code:'temporary_failure';
      const ok=await queue.retry(job,{errorCode:code,delaySeconds:delay});
      return {processed:true,jobId:job.jobId,status:ok?'retry':'lease_lost'};
    }
    const code=typeof result?.code==='string'&&/^[a-z0-9_]{1,64}$/.test(result.code)?result.code:'delivery_failed';
    const ok=await queue.fail(job,{errorCode:code});
    return {processed:true,jobId:job.jobId,status:ok?'failed':'lease_lost'};
  }};
}
