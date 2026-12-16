import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createAccountRegistration} from '@nikitiniu5-21/auth-core/accounts';
import {verifyPassword,sessionTokenDigest,createSessionToken} from '@nikitiniu5-21/auth-core';
const credentials={login:'Test.User',password:'synthetic passphrase',displayName:' Тест '};
function fixture(mode='open',displayNameRequired=false){
  const records=new Map(), invites=new Set();
  const store={async create(record,{invitationDigest}){
    const key=JSON.stringify([record.applicationId,record.login]);
    if(records.has(key) || (invitationDigest!==null && !invites.has(invitationDigest))) return false;
    if(invitationDigest!==null) invites.delete(invitationDigest);
    records.set(key,record); return true;
  }};
  const service=createAccountRegistration({store,applicationId:'demo',policy:{mode,allowAdminCreation:true},displayNameRequired});
  return {service,records,invites};
}
test('creates pending account, ignores client privilege fields, stores hash only',async()=>{
  const {service,records}=fixture();
  const result=await service.register({...credentials,role:'admin',status:'active'},{channel:'self'});
  assert.equal(result.created,true); assert.equal(result.account.login,'test.user'); assert.equal(result.account.displayName,'Тест');
  assert.equal(result.account.status,'pending'); assert.equal('passwordHash' in result.account,false);
  const [record]=records.values(); assert.equal('role' in record,false);
  assert.equal(await verifyPassword(credentials.password,record.passwordHash),true);
  assert.equal((await service.register({...credentials,login:'TEST.USER'},{channel:'self'})).created,false);
});
test('closed mode permits only authorized administrator',async()=>{
  const {service}=fixture('closed');
  assert.equal((await service.register(credentials,{channel:'self'})).created,false);
  assert.equal((await service.register(credentials,{channel:'administrator',administratorAuthorized:'true'})).created,false);
  assert.equal((await service.register(credentials,{channel:'administrator',administratorAuthorized:true})).created,true);
});
test('invitation verified and consumed atomically by store; replay denied',async()=>{
  const {service,invites}=fixture('invitation');
  const {token}=createSessionToken();
  assert.equal((await service.register(credentials,{channel:'self',invitationVerified:true})).created,false);
  assert.equal((await service.register({...credentials,invitationToken:token},{channel:'self'})).created,false);
  invites.add(sessionTokenDigest(token));
  assert.equal((await service.register({...credentials,invitationToken:token},{channel:'self'})).created,true);
  assert.equal((await service.register({...credentials,login:'other',invitationToken:token},{channel:'self'})).created,false);
});
test('validates required name, password and login',async()=>{
  const {service}=fixture('open',true);
  await assert.rejects(service.register({...credentials,displayName:null},{channel:'self'}));
  await assert.rejects(service.register({...credentials,password:'short'},{channel:'self'}));
  await assert.rejects(service.register({...credentials,login:'user\n'},{channel:'self'}));
});
