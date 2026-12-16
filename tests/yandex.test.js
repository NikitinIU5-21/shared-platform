import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createYandexIdProvider} from '@nikitiniu5-21/auth-core/yandex';
const secret='A'.repeat(43), challenge=createHash('sha256').update(secret).digest('base64url');
function response(status,value){return {status,async text(){return JSON.stringify(value);}};}
test('authorization URL uses exact redirect, minimal scope and PKCE S256',()=>{
  const provider=createYandexIdProvider({clientId:'client-123',redirectUri:'https://app.example.test/auth/yandex/callback',fetchImpl:async()=>{}});
  const u=new URL(provider.authorizationUrl({state:secret,codeChallenge:challenge,codeChallengeMethod:'S256'}));
  assert.equal(u.origin,'https://oauth.yandex.ru');assert.equal(u.pathname,'/authorize');
  assert.equal(u.searchParams.get('response_type'),'code');assert.equal(u.searchParams.get('client_id'),'client-123');
  assert.equal(u.searchParams.get('redirect_uri'),'https://app.example.test/auth/yandex/callback');
  assert.equal(u.searchParams.get('scope'),'login:info');assert.equal(u.searchParams.get('state'),secret);
  assert.equal(u.searchParams.get('code_challenge'),challenge);assert.equal(u.searchParams.get('code_challenge_method'),'S256');
  assert.equal(u.searchParams.has('client_secret'),false);
});
test('exchanges code with PKCE and returns minimal verified identity only',async()=>{
  const calls=[];
  const provider=createYandexIdProvider({clientId:'client-123',redirectUri:'https://app.example.test/callback',fetchImpl:async(url,options)=>{
    calls.push({url,options});
    if(url==='https://oauth.yandex.ru/token')return response(200,{token_type:'bearer',access_token:'secret-access-token',refresh_token:'secret-refresh-token',expires_in:3600});
    return response(200,{id:'123456789',psuid:'app-scoped-psuid-123',login:'test.login',client_id:'client-123',default_email:'private@example.test',first_name:'Private'});
  }});
  const result=await provider.authenticate({code:'auth-code',verifier:secret});
  assert.deepEqual(result,{provider:'yandex',subject:'app-scoped-psuid-123'});
  assert.equal(calls.length,2);
  assert.equal(calls[0].options.method,'POST');
  assert.match(calls[0].options.body,/grant_type=authorization_code/);
  assert.match(calls[0].options.body,/code_verifier=/);
  assert.doesNotMatch(calls[0].options.body,/client_secret/);
  assert.equal(calls[0].options.redirect,'error');
  assert.equal(calls[1].url,'https://login.yandex.ru/info?format=json');
  assert.equal(calls[1].options.headers.authorization,'OAuth secret-access-token');
  assert.equal(calls[1].options.redirect,'error');
  assert.equal(JSON.stringify(result).includes('private@example.test'),false);
  assert.equal(JSON.stringify(result).includes('secret-access-token'),false);
});
test('rejects invalid client identity, token and unsafe redirects',async()=>{
  const provider=createYandexIdProvider({clientId:'client-123',redirectUri:'https://app.example.test/callback',fetchImpl:async url=>url.endsWith('/token')?response(200,{token_type:'bearer',access_token:'x',expires_in:3600}):response(200,{id:'1',psuid:'attacker-psuid',login:'user',client_id:'attacker'})});
  await assert.rejects(provider.authenticate({code:'code',verifier:secret}),/identity response invalid/);
  assert.throws(()=>createYandexIdProvider({clientId:'x',redirectUri:'https://evil.test@trusted.test/cb',fetchImpl:async()=>{}}));
  assert.throws(()=>createYandexIdProvider({clientId:'x',redirectUri:'https://app.example.test/cb#fragment',fetchImpl:async()=>{}}));
  assert.throws(()=>createYandexIdProvider({clientId:'x',redirectUri:'http://example.test/cb',fetchImpl:async()=>{}}));
  assert.throws(()=>provider.authorizationUrl({state:'bad',codeChallenge:challenge,codeChallengeMethod:'S256'}));
  await assert.rejects(provider.authenticate({code:'bad\n',verifier:secret}));
});
test('rejects HTTP errors, malformed payload and redirects',async()=>{
  const failing=createYandexIdProvider({clientId:'client-123',redirectUri:'https://app.example.test/callback',fetchImpl:async()=>response(503,{})});
  await assert.rejects(failing.authenticate({code:'code',verifier:secret}),/request failed/);
  const redirect=createYandexIdProvider({clientId:'client-123',redirectUri:'https://app.example.test/callback',fetchImpl:async()=>{throw Error('redirect');}});
  await assert.rejects(redirect.authenticate({code:'code',verifier:secret}),/request failed/);
});
