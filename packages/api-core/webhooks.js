import {createHmac,timingSafeEqual} from 'node:crypto';
// Generic v1 signature contract; provider-specific signatures belong in consumer adapters.
// Store.processOnce must atomically deduplicate and commit handler effects, or roll back on failure.
export function createWebhookHandler({applicationId,provider,resolveSecret,store,handle,now=()=>Math.floor(Date.now()/1000),toleranceSeconds=300}){
 if(!applicationId||!provider||typeof resolveSecret!=='function'||typeof store?.processOnce!=='function'||typeof handle!=='function'||!Number.isInteger(toleranceSeconds)||toleranceSeconds<1||toleranceSeconds>900)throw new TypeError('Invalid webhook configuration');
 return async function receive({workspaceId,eventId,timestamp,signature,body}){
 if(typeof workspaceId!=='string'||!workspaceId||typeof eventId!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(eventId)||!Number.isSafeInteger(timestamp)||Math.abs(now()-timestamp)>toleranceSeconds||typeof signature!=='string'||!/^[a-f0-9]{64}$/.test(signature)||!Buffer.isBuffer(body)||body.length>1048576)throw new Error('invalid_webhook');
 const scope={applicationId,workspaceId,provider};
 const secret=await resolveSecret(scope);
 if(!Buffer.isBuffer(secret)||secret.length<32)throw new Error('webhook_unavailable');
 const expected=createHmac('sha256',secret).update(JSON.stringify([1,applicationId,workspaceId,provider,eventId,timestamp])+'\n').update(body).digest();
 if(!timingSafeEqual(expected,Buffer.from(signature,'hex')))throw new Error('invalid_webhook');
 return store.processOnce({...scope,eventId},tx=>handle({scope,eventId,body,tx}));
 };
}
