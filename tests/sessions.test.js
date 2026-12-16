import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createSessionService} from '@nikitiniu5-21/auth-core/sessions';
import {sessionTokenDigest} from '@nikitiniu5-21/auth-core';
function fixture() {
  let time = 1700000000;
  const records = new Map();
  const statuses = new Map();
  const key = (app,digest) => JSON.stringify([app,digest]);
  const store = {
    async insert(record) {
      const k = key(record.applicationId,record.digest);
      if (records.has(k)) throw Error('Duplicate');
      records.set(k,{...record});
    },
    async find(app,digest) { const record=records.get(key(app,digest)); return record?{...record,accountStatus:statuses.get(key(app,record.subjectId))??'active'}:null; },
    async revoke(app,digest) { records.delete(key(app,digest)); }
  };
  const make = applicationId => createSessionService({store,applicationId,ttlSeconds:60,now:()=>time});
  return {service:make('app-a'),other:make('app-b'),records,statuses,setStatus:(app,subject,status)=>statuses.set(key(app,subject),status),advance:n=>{time+=n;}};
}
test('session stores digest only, returns verified subject',async()=>{
  const {service,records}=fixture();
  const {token,expiresAt}=await service.issue('user-1');
  const [record]=records.values();
  assert.equal(record.digest,sessionTokenDigest(token));
  assert.equal(Object.values(record).includes(token),false);
  assert.deepEqual(await service.verify(token),{subjectId:'user-1',expiresAt});
});
test('inactive account sessions stop verifying immediately',async()=>{
  const {service,setStatus}=fixture();const {token}=await service.issue('user');
  setStatus('app-a','user','disabled');assert.equal(await service.verify(token),null);
  setStatus('app-a','user','active');assert.ok(await service.verify(token));
});
test('session expires exactly at expiry boundary',async()=>{
  const {service,advance}=fixture();
  const {token}=await service.issue('user');
  advance(59); assert.ok(await service.verify(token));
  advance(1); assert.equal(await service.verify(token),null);
});
test('scope, revoke and malformed token',async()=>{
  const {service,other}=fixture();
  const {token}=await service.issue('user');
  assert.equal(await other.verify(token),null);
  await other.revoke(token); assert.ok(await service.verify(token));
  await service.revoke(token); assert.equal(await service.verify(token),null);
  assert.equal(await service.verify('bad'),null);
});
test('rejects invalid input and corrupted records',async()=>{
  const {service,records}=fixture();
  await assert.rejects(service.issue(''));
  await assert.rejects(service.issue('user\n'));
  assert.throws(()=>sessionTokenDigest('a'.repeat(64)+'\n'));
  const {token}=await service.issue('user');
  const [record]=records.values();
  record.subjectId=''; assert.equal(await service.verify(token),null);
  record.subjectId='user'; record.expiresAt=record.createdAt+31*86400;
  assert.equal(await service.verify(token),null);
});
