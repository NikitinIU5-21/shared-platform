import test from 'node:test';
import assert from 'node:assert/strict';
import {createHttpClient} from '../packages/api-core/http-client.js';
const origin='https://provider.example';
test('rejects unapproved origins and redirects',async()=>{
 let calls=0;const request=createHttpClient({origins:[origin],fetchImpl:async()=>{calls++;return new Response(null,{status:302,headers:{location:'https://other.example'}});}});
 for(const url of ['http://provider.example','https://provider.example.evil.test','https://user@provider.example','https://other.example'])await assert.rejects(request(url),/destination_denied/);
 assert.equal(calls,0);await assert.rejects(request(origin),/redirect_denied/);assert.equal(calls,1);
});
test('safe reads retry but POST never replays',async()=>{
 let calls=0;const request=createHttpClient({origins:[origin],retries:2,fetchImpl:async()=>{calls++;return new Response(null,{status:503});}});
 assert.equal((await request(origin)).status,503);assert.equal(calls,3);
 calls=0;assert.equal((await request(origin,{method:'POST',body:'synthetic'})).status,503);assert.equal(calls,1);
});
test('transport errors are redacted and retries bounded',async()=>{
 let calls=0;const request=createHttpClient({origins:[origin],retries:1,fetchImpl:async()=>{calls++;throw Error('secret-token');}});
 await assert.rejects(request(origin),{message:'upstream_unavailable'});assert.equal(calls,2);
 calls=0;await assert.rejects(request(origin,{method:'POST'}),{message:'upstream_unavailable'});assert.equal(calls,1);
});
