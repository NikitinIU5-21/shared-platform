import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createCsrfProtection} from '@nikitiniu5-21/security-core/csrf';
import {verifyRequestOrigin,verifyCsrfRequest} from '@nikitiniu5-21/security-core/origin';
import {createRateLimiter} from '@nikitiniu5-21/security-core/rate-limit';
import {createAuditLogger} from '@nikitiniu5-21/security-core/audit';

test('CSRF tokens are bound to app and session, expire, and use double-submit validation',()=>{
  let now=1700000000;const key=Buffer.alloc(32,0x31);
  const csrf=createCsrfProtection({applicationId:'app-a',key,ttlSeconds:60,now:()=>now});
  const token=csrf.issue('session-1');
  assert.equal(csrf.verify(token,'session-1'),true);
  assert.equal(csrf.verify(token,'session-2'),false);
  assert.equal(createCsrfProtection({applicationId:'app-b',key,ttlSeconds:60,now:()=>now}).verify(token,'session-1'),false);
  assert.equal(verifyCsrfRequest({csrfProtection:csrf,cookieToken:token,headerToken:token,sessionId:'session-1'}),true);
  assert.equal(verifyCsrfRequest({csrfProtection:csrf,cookieToken:token,headerToken:token+'x',sessionId:'session-1'}),false);
  const changed=token.slice(0,-1)+(token.endsWith('0')?'1':'0');
  assert.equal(csrf.verify(changed,'session-1'),false);
  now+=60;assert.equal(csrf.verify(token,'session-1'),false);
  assert.throws(()=>csrf.issue('bad session'));
  assert.throws(()=>createCsrfProtection({applicationId:'app',key:Buffer.alloc(16)}));
});

test('unsafe requests require an exact allowlisted Origin and reject cross-site fetches',()=>{
  const allowed=['https://app.example.test','https://admin.example.test'];
  assert.equal(verifyRequestOrigin({method:'POST',origin:'https://app.example.test',allowedOrigins:allowed}),true);
  assert.equal(verifyRequestOrigin({method:'POST',origin:'https://evil.example.test',allowedOrigins:allowed}),false);
  assert.equal(verifyRequestOrigin({method:'POST',origin:'https://app.example.test/path',allowedOrigins:allowed}),false);
  assert.equal(verifyRequestOrigin({method:'POST',origin:'https://app.example.test',allowedOrigins:allowed,fetchSite:'cross-site'}),false);
  assert.equal(verifyRequestOrigin({method:'POST',origin:null,allowedOrigins:allowed}),false);
  assert.equal(verifyRequestOrigin({method:'GET',origin:null,allowedOrigins:allowed}),true);
  assert.equal(verifyRequestOrigin({method:'POST',origin:'https://app.example.test',allowedOrigins:['https://app.example.test/path']}),false);
});

test('rate limiter hashes raw identities and enforces atomic fixed-window limits',async()=>{
  let now=1700000000;const buckets=new Map(),seen=[];
  const store={async increment(input){seen.push(input);const k=[input.applicationId,input.bucketDigest,input.windowStart].join(':');const next=Math.min((buckets.get(k)||0)+1,input.maxCount);buckets.set(k,next);return next;}};
  const limiter=createRateLimiter({store,applicationId:'app-a',lookupKey:Buffer.alloc(32,0x52),now:()=>now});
  const results=[];for(let i=0;i<4;i++)results.push(await limiter.consume({scope:'login',identity:'person@example.test',limit:3,windowSeconds:60}));
  assert.deepEqual(results.map(x=>x.allowed),[true,true,true,false]);assert.equal(results[3].remaining,0);
  assert.ok(results[3].retryAfterSeconds>=1&&results[3].retryAfterSeconds<=60);
  assert.match(seen[0].bucketDigest,/^[a-f0-9]{64}$/);assert.equal(JSON.stringify(seen).includes('person@example.test'),false);
  await limiter.consume({scope:'login',identity:'other@example.test',limit:3,windowSeconds:60});
  assert.notEqual(seen[0].bucketDigest,seen[4].bucketDigest);
  now+=60;assert.equal((await limiter.consume({scope:'login',identity:'person@example.test',limit:3,windowSeconds:60})).allowed,true);
  await assert.rejects(limiter.consume({scope:'login',identity:'person@example.test',limit:0,windowSeconds:60}));
});

test('audit logger stores allowlisted metadata only and rejects accidental secrets or PII fields',async()=>{
  const events=[];const logger=createAuditLogger({applicationId:'app-a',store:{async append(e){events.push(e);return true;}},now:()=>1700000000});
  const id=await logger.record({action:'auth.login',outcome:'denied',reason:'invalid_credentials',actorId:'~account-42',requestId:'req-123',method:'POST',route:'/api/login',statusCode:401});
  assert.equal(id,events[0].eventId);assert.equal(events[0].applicationId,'app-a');assert.equal(events[0].occurredAt,1700000000);assert.equal(events[0].route,'/api/login');
  assert.equal('password' in events[0],false);assert.equal('email' in events[0],false);assert.equal('ip' in events[0],false);
  await assert.rejects(logger.record({action:'auth.login',outcome:'failure',password:'secret'}),TypeError);
  await assert.rejects(logger.record({action:'auth.login',outcome:'failure',email:'person@example.test'}),TypeError);
  await assert.rejects(logger.record({action:'auth.login',outcome:'failure',actorId:'person@example.test'}),TypeError);
  await assert.rejects(logger.record({action:'auth.login',outcome:'failure',route:'/api/login?token=secret'}),TypeError);
  const failing=createAuditLogger({applicationId:'app-a',store:{async append(){return false;}}});
  await assert.rejects(failing.record({action:'auth.logout',outcome:'success'}),/not stored/);
});
