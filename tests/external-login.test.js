import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createExternalLoginService} from '@nikitiniu5-21/auth-core/external-login';
const binding='B'.repeat(43),state='S'.repeat(43),verifier='V'.repeat(43),nonce='N'.repeat(43);
const token='a'.repeat(64);
function make(provider='google',linked=true){
  const calls=[];
  const attempts={async begin(p,b){calls.push(['begin',p,b]);return {state,codeChallenge:'C'.repeat(43),codeChallengeMethod:'S256',nonce,expiresAt:1700000300};},
    async consume(p,s,b){calls.push(['consume',p,s,b]);return s===state&&b===binding?{verifier,nonce}:null;}};
  const identities={async resolve(p,subject){calls.push(['resolve',p,subject]);return linked?{subjectId:'local-user-1'}:null;}};
  const sessions={async issue(subjectId){calls.push(['issue',subjectId]);return {token,expiresAt:1700003600};}};
  const adapter={authorizationUrl(attempt){calls.push(['authorize',attempt]);return 'https://accounts.google.com/o/oauth2/v2/auth?state='+attempt.state;},
    async authenticateResponse(response,attempt){calls.push(['authenticate',response,attempt]);return {provider,subject:'provider-subject-1'};}};
  return {service:createExternalLoginService({oauthAttempts:attempts,identities,sessions,providers:{google:adapter}}),calls};
}
test('begin returns only the authorization URL, state and expiry',async()=>{
  const {service,calls}=make();
  const result=await service.begin('google',binding);
  assert.deepEqual(result,{started:true,authorizationUrl:'https://accounts.google.com/o/oauth2/v2/auth?state='+state,state,expiresAt:1700000300});
  assert.equal(JSON.stringify(result).includes(verifier),false);assert.equal(JSON.stringify(result).includes(nonce),false);
  assert.deepEqual(calls.map(x=>x[0]),['begin','authorize']);
});
test('complete consumes attempt, resolves existing identity and issues local session',async()=>{
  const {service,calls}=make();
  const result=await service.complete('google',{state,code:'authorization-code'},binding);
  assert.deepEqual(result,{authenticated:true,provider:'google',subjectId:'local-user-1',token,expiresAt:1700003600});
  assert.deepEqual(calls.map(x=>x[0]),['consume','authenticate','resolve','issue']);
  assert.deepEqual(calls[2],['resolve','google','provider-subject-1']);
});
test('invalid state/browser binding is consumed once and never authenticates',async()=>{
  const {service,calls}=make();
  const result=await service.complete('google',{state:'wrong',code:'authorization-code'},binding);
  assert.deepEqual(result,{authenticated:false,reason:'invalid_oauth_attempt'});
  assert.deepEqual(calls.map(x=>x[0]),['consume']);
});
test('unlinked external identity never creates or auto-links a local account',async()=>{
  const {service,calls}=make('google',false);
  const result=await service.complete('google',{state,code:'authorization-code'},binding);
  assert.deepEqual(result,{authenticated:false,reason:'identity_not_linked'});
  assert.deepEqual(calls.map(x=>x[0]),['consume','authenticate','resolve']);
});
test('provider mismatch and unsafe authorization URLs fail closed',async()=>{
  const {service}=make('apple');
  await assert.rejects(service.complete('google',{state,code:'authorization-code'},binding),/External authentication failed/);
  const unsafe=createExternalLoginService({oauthAttempts:{begin:async()=>({state,expiresAt:1700000300}),consume:async()=>null},
    identities:{resolve:async()=>null},sessions:{issue:async()=>({})},
    providers:{google:{authorizationUrl:()=> 'https://evil.example/authorize',authenticateResponse:async()=>({})}}});
  await assert.rejects(unsafe.begin('google',binding),/unsafe authorization URL/);
});
test('provider allowlist rejects unsupported providers',async()=>{
  const {service}=make();
  assert.deepEqual(await service.begin('unknown',binding),{started:false});
  assert.deepEqual(await service.complete('unknown',{state,code:'x'},binding),{authenticated:false,reason:'invalid_oauth_attempt'});
});
