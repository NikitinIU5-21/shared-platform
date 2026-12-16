import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createGoogleIdProvider} from '@nikitiniu5-21/auth-core/google-id';
import {createAppleIdProvider} from '@nikitiniu5-21/auth-core/apple-id';
const secret='A'.repeat(43),challenge=createHash('sha256').update(secret).digest('base64url');
const state=createHash('sha256').update('provider-state').digest('base64url');
const nonce=createHash('sha256').update('provider-nonce').digest('base64url');
const now=1700000000,idToken='eyJhbGciOiJSUzI1NiIsImtpZCI6InRlc3QifQ.eyJzdWIiOiJzdWJqZWN0In0.c2ln';
const response=(status,value)=>({status,async text(){return JSON.stringify(value);}});
const googleClaims={iss:'https://accounts.google.com',sub:'google-subject-123',aud:'google-client.apps.googleusercontent.com',iat:now-10,exp:now+3500,nonce};
const appleClaims={iss:'https://appleid.apple.com',sub:'apple-subject-123',aud:'com.example.web',iat:now-10,exp:now+3500,nonce};

test('Google authorization uses OIDC, nonce and S256 PKCE',()=>{
  const p=createGoogleIdProvider({clientId:'google-client.apps.googleusercontent.com',redirectUri:'https://app.example.test/auth/google/callback',
    clientSecretProvider:async()=>'google-client-secret',verifyIdToken:async()=>googleClaims,fetchImpl:async()=>{},now:()=>now});
  const u=new URL(p.authorizationUrl({state,nonce,codeChallenge:challenge,codeChallengeMethod:'S256'}));
  assert.equal(u.origin,'https://accounts.google.com');assert.equal(u.pathname,'/o/oauth2/v2/auth');
  assert.equal(u.searchParams.get('response_type'),'code');assert.equal(u.searchParams.get('scope'),'openid email');
  assert.equal(u.searchParams.get('client_id'),'google-client.apps.googleusercontent.com');
  assert.equal(u.searchParams.get('state'),state);assert.equal(u.searchParams.get('nonce'),nonce);
  assert.equal(u.searchParams.get('code_challenge'),challenge);assert.equal(u.searchParams.get('code_challenge_method'),'S256');
});

test('Google exchanges code and returns only verified stable subject',async()=>{
  const calls=[],verified=[];
  const p=createGoogleIdProvider({clientId:'google-client.apps.googleusercontent.com',redirectUri:'https://app.example.test/callback',
    clientSecretProvider:async()=>'google-client-secret',
    verifyIdToken:async(token,context)=>{verified.push({token,context});return {...googleClaims,email:'private@example.test'};},
    fetchImpl:async(url,options)=>{calls.push({url,options});return response(200,{access_token:'secret-access',refresh_token:'secret-refresh',
      token_type:'Bearer',expires_in:3600,id_token:idToken});},now:()=>now});
  const result=await p.authenticate({code:'google-code',verifier:secret,nonce});
  assert.deepEqual(result,{provider:'google',subject:'google-subject-123'});
  assert.equal(calls[0].url,'https://oauth2.googleapis.com/token');assert.equal(calls[0].options.redirect,'error');
  const body=new URLSearchParams(calls[0].options.body);
  assert.equal(body.get('client_secret'),'google-client-secret');assert.equal(body.get('code_verifier'),secret);
  assert.equal(body.get('redirect_uri'),'https://app.example.test/callback');
  assert.equal(verified[0].context.discoveryUrl,'https://accounts.google.com/.well-known/openid-configuration');
  assert.deepEqual(verified[0].context.algorithms,['RS256']);assert.deepEqual(verified[0].context.issuers,['https://accounts.google.com','accounts.google.com']);
  assert.equal(JSON.stringify(result).includes('private@example.test'),false);
  assert.equal(JSON.stringify(result).includes('secret-access'),false);
});

test('Google rejects wrong nonce, audience, expiry and malformed callback',async()=>{
  const base={clientId:'google-client.apps.googleusercontent.com',redirectUri:'https://app.example.test/callback',
    clientSecretProvider:async()=>'secret',fetchImpl:async()=>response(200,{access_token:'access',token_type:'Bearer',expires_in:3600,id_token:idToken}),now:()=>now};
  const wrongNonce=createGoogleIdProvider({...base,verifyIdToken:async()=>({...googleClaims,nonce:state})});
  await assert.rejects(wrongNonce.authenticate({code:'code',verifier:secret,nonce}),/nonce invalid/);
  const wrongAud=createGoogleIdProvider({...base,verifyIdToken:async()=>({...googleClaims,aud:'other-client'})});
  await assert.rejects(wrongAud.authenticate({code:'code',verifier:secret,nonce}),/audience invalid/);
  const expired=createGoogleIdProvider({...base,verifyIdToken:async()=>({...googleClaims,exp:now})});
  await assert.rejects(expired.authenticate({code:'code',verifier:secret,nonce}),/time invalid/);
  const malformed=createGoogleIdProvider({...base,verifyIdToken:async()=>googleClaims});
  await assert.rejects(malformed.authenticate({code:'code',verifier:'bad',nonce}),/Invalid Google authorization response/);
  assert.throws(()=>createGoogleIdProvider({...base,redirectUri:'http://example.test/callback',verifyIdToken:async()=>googleClaims}));
});

test('Apple authorization uses form_post and nonce without PKCE fields',()=>{
  const p=createAppleIdProvider({clientId:'com.example.web',redirectUri:'https://app.example.test/auth/apple/callback',
    clientSecretProvider:async()=>'signed-client-secret.jwt',verifyIdToken:async()=>appleClaims,fetchImpl:async()=>{},now:()=>now});
  const u=new URL(p.authorizationUrl({state,nonce,codeChallenge:challenge,codeChallengeMethod:'S256'}));
  assert.equal(u.origin,'https://appleid.apple.com');assert.equal(u.pathname,'/auth/authorize');
  assert.equal(u.searchParams.get('response_type'),'code id_token');assert.equal(u.searchParams.get('response_mode'),'form_post');
  assert.equal(u.searchParams.get('state'),state);assert.equal(u.searchParams.get('nonce'),nonce);
  assert.equal(u.searchParams.has('code_challenge'),false);assert.equal(u.searchParams.has('scope'),false);
});

test('Apple exchanges code using signed client secret and returns only verified subject',async()=>{
  const calls=[],verified=[];
  const p=createAppleIdProvider({clientId:'com.example.web',redirectUri:'https://app.example.test/callback',
    clientSecretProvider:async()=>'signed-client-secret.jwt',
    verifyIdToken:async(token,context)=>{verified.push({token,context});return {...appleClaims,email:'private@relay.example.test'};},
    fetchImpl:async(url,options)=>{calls.push({url,options});return response(200,{access_token:'secret-access',refresh_token:'secret-refresh',
      token_type:'Bearer',expires_in:3600,id_token:idToken});},now:()=>now});
  const result=await p.authenticate({code:'apple-code',nonce});
  assert.deepEqual(result,{provider:'apple',subject:'apple-subject-123'});
  assert.equal(calls[0].url,'https://appleid.apple.com/auth/token');assert.equal(calls[0].options.redirect,'error');
  const body=new URLSearchParams(calls[0].options.body);
  assert.equal(body.get('client_secret'),'signed-client-secret.jwt');assert.equal(body.has('code_verifier'),false);
  assert.equal(verified[0].context.jwksUri,'https://appleid.apple.com/auth/keys');
  assert.deepEqual(verified[0].context.algorithms,['RS256']);
  assert.equal(JSON.stringify(result).includes('private@relay.example.test'),false);
  assert.equal(JSON.stringify(result).includes('secret-access'),false);
});

test('Apple rejects wrong issuer, nonce, audience and insecure callback',async()=>{
  const base={clientId:'com.example.web',redirectUri:'https://app.example.test/callback',
    clientSecretProvider:async()=>'secret',fetchImpl:async()=>response(200,{access_token:'access',token_type:'Bearer',expires_in:3600,id_token:idToken}),now:()=>now};
  const wrongIssuer=createAppleIdProvider({...base,verifyIdToken:async()=>({...appleClaims,iss:'https://attacker.example'})});
  await assert.rejects(wrongIssuer.authenticate({code:'code',nonce}),/claims invalid/);
  const wrongNonce=createAppleIdProvider({...base,verifyIdToken:async()=>({...appleClaims,nonce:state})});
  await assert.rejects(wrongNonce.authenticate({code:'code',nonce}),/nonce invalid/);
  const wrongAud=createAppleIdProvider({...base,verifyIdToken:async()=>({...appleClaims,aud:'other-app'})});
  await assert.rejects(wrongAud.authenticate({code:'code',nonce}),/audience invalid/);
  assert.throws(()=>createAppleIdProvider({...base,redirectUri:'http://app.example.test/callback',verifyIdToken:async()=>appleClaims}));
  assert.throws(()=>createAppleIdProvider({...base,redirectUri:'https://localhost/callback',verifyIdToken:async()=>appleClaims}));
});
