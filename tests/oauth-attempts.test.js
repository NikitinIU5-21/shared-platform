import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createOAuthAttempts,createOAuthBrowserBinding} from '@nikitiniu5-21/auth-core/oauth-attempts';
test('OAuth state bound to app/provider/browser, PKCE S256, expiry and single consumption',async()=>{
  let now=1700000000;
  const records=new Map();
  const key=(a,s)=>JSON.stringify([a,s]);
  const store={
    async insert(r){const k=key(r.applicationId,r.stateDigest);if(records.has(k))return false;records.set(k,{...r});return true;},
    async consume(c){const k=key(c.applicationId,c.stateDigest),r=records.get(k);
      if(!r||r.provider!==c.provider||r.browserDigest!==c.browserDigest||r.expiresAt<=now)return null;
      records.delete(k);return r;}
  };
  const make=applicationId=>createOAuthAttempts({store,applicationId,providers:['yandex','vk','google','apple'],ttlSeconds:60,now:()=>now});
  const a=make('app'),b=make('other'),browser=createOAuthBrowserBinding(),wrong=createOAuthBrowserBinding();
  await assert.rejects(a.begin('unknown',browser));
  await assert.rejects(a.begin('yandex','bad'));
  const r=await a.begin('yandex',browser);
  assert.equal('verifier' in r,false);
  const stored=[...records.values()][0];
  assert.equal(stored.stateDigest,createHash('sha256').update(r.state,'ascii').digest('hex'));
  assert.ok(!Object.values(stored).includes(r.state)&&!Object.values(stored).includes(browser));
  assert.equal(await b.consume('yandex',r.state,browser),null);
  assert.equal(await a.consume('vk',r.state,browser),null);
  assert.equal(await a.consume('yandex',r.state,wrong),null);
  assert.equal(await a.consume('yandex',r.state+'\n',browser),null);
  const results=await Promise.all([a.consume('yandex',r.state,browser),a.consume('yandex',r.state,browser)]);
  const accepted=results.filter(Boolean);
  assert.equal(accepted.length,1);
  assert.equal(createHash('sha256').update(accepted[0].verifier,'ascii').digest('base64url'),r.codeChallenge);
  assert.equal(r.codeChallengeMethod,'S256');assert.equal(accepted[0].nonce,r.nonce);
  const exp=await a.begin('vk',browser);
  now+=60;assert.equal(await a.consume('vk',exp.state,browser),null);
});
