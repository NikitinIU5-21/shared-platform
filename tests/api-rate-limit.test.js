import test from 'node:test';
import assert from 'node:assert/strict';
import {createApiHandler} from '../packages/api-core/index.js';
import {createApiRateGuard} from '../packages/api-core/rate-limit.js';
test('rate guard blocks excess requests and isolates workspace',async()=>{
 const buckets=new Map();let time=100,workspaceId='w',calls=0;
 const store={increment:({bucketDigest,windowStart,maxCount})=>{const k=bucketDigest+':'+windowStart;const n=Math.min(maxCount,(buckets.get(k)||0)+1);buckets.set(k,n);return n;}};
 const rateGuard=createApiRateGuard({applicationId:'app',store,lookupKey:Buffer.alloc(32,1),now:()=>time,limit:1,windowSeconds:60});
 const dispatch=createApiHandler({authenticate:()=>({applicationId:'app',workspaceId,actorId:'a'}),authorize:()=>true,rateGuard,routes:[{method:'GET',path:'/v1/test',permission:'read',validate:()=>null,handle:()=>++calls}]});
 const r={method:'GET',path:'/v1/test'};
 assert.equal((await dispatch(r)).status,200);
 assert.deepEqual(await dispatch(r),{status:429,body:{error:{code:'rate_limited'}}});assert.equal(calls,1);
 workspaceId='other';assert.equal((await dispatch(r)).status,200);
 workspaceId='w';time=120;assert.equal((await dispatch(r)).status,200);
});
