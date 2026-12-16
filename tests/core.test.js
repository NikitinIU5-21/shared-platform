import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { encryptBytes, decryptBytes, MAX_BYTES } from '@nikitiniu5-21/security-core';
import { hashPassword, verifyPassword, createSessionToken, sessionTokenDigest } from '@nikitiniu5-21/auth-core';
import { sealMedia, openMedia } from '@nikitiniu5-21/media-core';

const key = randomBytes(32);
const opts = {key, keyId:'test-key', context:{applicationId:'demo',ownerId:'test',objectId:'object'}};
test('encryption roundtrip, randomized nonce', () => {
  const input = Buffer.from('synthetic');
  const a = encryptBytes(input,opts), b = encryptBytes(input,opts);
  assert.notEqual(a.iv,b.iv);
  assert.deepEqual(decryptBytes(a,opts),input);
});
test('rejects altered data, wrong key and different owner', () => {
  const env = encryptBytes(Buffer.from('test'),opts);
  assert.throws(()=>decryptBytes({...env,data:'AAAAAA=='},opts));
  assert.throws(()=>decryptBytes(env,{...opts,key:randomBytes(32)}));
  assert.throws(()=>decryptBytes(env,{...opts,context:{...opts.context,ownerId:'different'}}));
  assert.throws(()=>decryptBytes(env,{...opts,keyId:'other'}));
});
test('bounds and invalid envelopes',()=>{
  assert.throws(()=>encryptBytes(Buffer.alloc(MAX_BYTES+1),opts));
  assert.throws(()=>encryptBytes(Buffer.from('x'),{...opts,key:Buffer.alloc(16)}));
  assert.throws(()=>decryptBytes({version:2},opts));
});
test('password verification and malformed records',async()=>{
  const h=await hashPassword('synthetic password');
  assert.equal(await verifyPassword('synthetic password',h),true);
  assert.equal(await verifyPassword('wrong',h),false);
  assert.equal(await verifyPassword('wrong','malformed'),false);
  assert.notEqual(h,await hashPassword('synthetic password'));
});
test('session tokens',()=>{
  const a=createSessionToken(), b=createSessionToken();
  assert.notEqual(a.token,b.token);
  assert.notEqual(a.token,a.digest);
  assert.equal(sessionTokenDigest(a.token),a.digest);
  assert.throws(()=>sessionTokenDigest('bad'));
});
test('media envelope',()=>{
  const bytes=Buffer.from([1,2,3,4]);
  assert.deepEqual(openMedia(sealMedia(bytes,opts),opts),bytes);
  assert.throws(()=>sealMedia(Buffer.alloc(0),opts));
});
