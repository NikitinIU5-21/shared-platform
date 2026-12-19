import test from 'node:test';
import assert from 'node:assert/strict';
import {createMediaQuotaService,createInMemoryMediaQuotaStore} from '../packages/media-core/quotas.js';
const config=()=>({store:createInMemoryMediaQuotaStore(),applicationId:'app',maxObjects:2,maxBytes:100});
test('quota enforces object and byte limits and reports remaining capacity',async()=>{
 const q=createMediaQuotaService(config());
 await q.reserve({ownerId:'u',objectId:'one',estimatedBytes:40});
 await q.commit({ownerId:'u',objectId:'one',actualBytes:35});
 await q.reserve({ownerId:'u',objectId:'two',estimatedBytes:60});
 await q.commit({ownerId:'u',objectId:'two',actualBytes:55});
 assert.deepEqual(await q.usage({ownerId:'u'}),{objects:2,bytes:90,limits:{objects:2,bytes:100},remaining:{objects:0,bytes:10}});
 await assert.rejects(q.reserve({ownerId:'u',objectId:'three',estimatedBytes:1}),e=>e.code==='MEDIA_QUOTA_EXCEEDED');
 await q.release({ownerId:'u',objectId:'one'});
 await q.reserve({ownerId:'u',objectId:'three',estimatedBytes:10});
});
test('quota isolates owners and applications',async()=>{
 const store=createInMemoryMediaQuotaStore(),a=createMediaQuotaService({store,applicationId:'a',maxObjects:1,maxBytes:10}),b=createMediaQuotaService({store,applicationId:'b',maxObjects:1,maxBytes:10});
 await a.reserve({ownerId:'u',objectId:'x',estimatedBytes:10});
 await b.reserve({ownerId:'u',objectId:'x',estimatedBytes:10});
 assert.equal((await a.usage({ownerId:'u'})).objects,1);assert.equal((await b.usage({ownerId:'u'})).objects,1);
});
test('quota rejects invalid inputs and does not commit beyond limit',async()=>{
 const q=createMediaQuotaService(config());
 await assert.rejects(q.reserve({ownerId:'u',objectId:'x',estimatedBytes:0}));
 await q.reserve({ownerId:'u',objectId:'x',estimatedBytes:80});
 await assert.rejects(q.commit({ownerId:'u',objectId:'x',actualBytes:101}));
 assert.equal((await q.usage({ownerId:'u'})).bytes,80);
});

test('in-memory quota commit is idempotent and rejects a conflicting retry',async()=>{
 const q=createMediaQuotaService(config());
 await q.reserve({ownerId:'u',objectId:'x',estimatedBytes:20});
 await q.commit({ownerId:'u',objectId:'x',actualBytes:18});
 await q.commit({ownerId:'u',objectId:'x',actualBytes:18});
 await assert.rejects(q.commit({ownerId:'u',objectId:'x',actualBytes:19}),/commit failed/);
 assert.equal((await q.usage({ownerId:'u'})).bytes,18);
});
