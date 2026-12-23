import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {createWebhookHandler} from '../packages/api-core/webhooks.js';
test('webhook signature, freshness, scope and duplicate handling',async()=>{
 const secret=Buffer.alloc(32,9),seen=new Set();let calls=0;
 const receive=createWebhookHandler({applicationId:'app',provider:'mock',resolveSecret:()=>secret,now:()=>1000,store:{async processOnce(scope,fn){const k=JSON.stringify(scope);if(seen.has(k))return 'duplicate';const result=await fn({});seen.add(k);return result;}},handle:()=>{calls++;return 'accepted';}});
 const body=Buffer.from('synthetic'),timestamp=1000,eventId='event-1',workspaceId='w';
 const signature=createHmac('sha256',secret).update(JSON.stringify([1,'app',workspaceId,'mock',eventId,timestamp])+'\n').update(body).digest('hex');
 const request={body,timestamp,eventId,workspaceId,signature};
 for(const changed of [{body:Buffer.from('changed')},{timestamp:600},{workspaceId:'other'},{eventId:'other'},{signature:'0'.repeat(64)}])await assert.rejects(receive({...request,...changed}),/invalid_webhook/);
 assert.equal(calls,0);assert.equal(await receive(request),'accepted');assert.equal(await receive(request),'duplicate');assert.equal(calls,1);
});
