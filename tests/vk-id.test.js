import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createVkIdProvider} from '@nikitiniu5-21/auth-core/vk-id';
const secret='A'.repeat(43),challenge=createHash('sha256').update(secret).digest('base64url'),state=createHash('sha256').update('vk-state').digest('base64url'),wrongState=createHash('sha256').update('wrong-vk-state').digest('base64url');
function response(status,value){return {status,async text(){return JSON.stringify(value);}};}
test('authorization URL uses VK ID host, exact callback and S256',()=>{
  const provider=createVkIdProvider({clientId:'54965517',redirectUri:'https://app.example.test/auth/vk/callback',fetchImpl:async()=>{}});
  const u=new URL(provider.authorizationUrl({state:secret,codeChallenge:challenge,codeChallengeMethod:'S256'}));
  assert.equal(u.origin,'https://id.vk.ru');assert.equal(u.pathname,'/authorize');
  assert.equal(u.searchParams.get('response_type'),'code');assert.equal(u.searchParams.get('client_id'),'54965517');
  assert.equal(u.searchParams.get('redirect_uri'),'https://app.example.test/auth/vk/callback');
  assert.equal(u.searchParams.get('state'),secret);assert.equal(u.searchParams.get('code_challenge'),challenge);
  assert.equal(u.searchParams.get('code_challenge_method'),'s256');assert.equal(u.searchParams.has('scope'),false);
});
test('exchanges code with device_id, verifier and state; returns only provider subject',async()=>{
  const calls=[];
  const provider=createVkIdProvider({clientId:'54965517',redirectUri:'https://app.example.test/callback',fetchImpl:async(url,options)=>{
    calls.push({url,options});
    return response(200,{access_token:'secret-access',refresh_token:'secret-refresh',token_type:'bearer',
      expires_in:3600,state, user_id:123456789,scope:''});
  }});
  const result=await provider.authenticate({code:'vk-code',deviceId:'device-123',state,verifier:secret});
  assert.deepEqual(result,{provider:'vk',subject:'123456789'});
  assert.equal(calls.length,1);assert.equal(calls[0].options.method,'POST');
  const u=new URL(calls[0].url);
  assert.equal(u.origin,'https://id.vk.ru');assert.equal(u.pathname,'/oauth2/auth');
  assert.equal(u.searchParams.get('grant_type'),'authorization_code');
  assert.equal(u.searchParams.get('client_id'),'54965517');
  assert.equal(u.searchParams.get('redirect_uri'),'https://app.example.test/callback');
  assert.equal(u.searchParams.get('code_verifier'),secret);assert.equal(u.searchParams.get('state'),state);
  assert.equal(u.searchParams.get('device_id'),'device-123');
  assert.equal(calls[0].options.body,'code=vk-code');assert.equal(calls[0].options.redirect,'error');
  assert.equal(u.searchParams.has('client_secret'),false);
  assert.equal(JSON.stringify(result).includes('secret-access'),false);
});
test('rejects state mismatch, invalid device, identity and insecure callback',async()=>{
  const provider=createVkIdProvider({clientId:'54965517',redirectUri:'https://app.example.test/callback',fetchImpl:async()=>response(200,{
    access_token:'token',token_type:'bearer',expires_in:3600,state:wrongState,user_id:123
  })});
  await assert.rejects(provider.authenticate({code:'code',deviceId:'device-123',state,verifier:secret}),/token response invalid/);
  await assert.rejects(provider.authenticate({code:'code',deviceId:'x',state:'B'.repeat(43),verifier:secret}),/Invalid VK ID authorization response/);
  assert.throws(()=>createVkIdProvider({clientId:'x',redirectUri:'http://example.test/callback',fetchImpl:async()=>{}}));
  assert.throws(()=>createVkIdProvider({clientId:'1',redirectUri:'https://example.test/cb#fragment',fetchImpl:async()=>{}}));
  assert.throws(()=>createVkIdProvider({clientId:'1x',redirectUri:'https://example.test/cb',fetchImpl:async()=>{}}));
});
test('rejects failed HTTP exchange and malformed authorize attempt',async()=>{
  const failing=createVkIdProvider({clientId:'1',redirectUri:'https://example.test/callback',fetchImpl:async()=>response(503,{})});
  await assert.rejects(failing.authenticate({code:'code',deviceId:'device-123',state:'B'.repeat(43),verifier:secret}),/request failed/);
  assert.throws(()=>failing.authorizationUrl({state:'bad',codeChallenge:challenge,codeChallengeMethod:'S256'}));
});
