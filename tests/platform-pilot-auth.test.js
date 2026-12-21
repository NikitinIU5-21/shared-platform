import test from 'node:test';
import assert from 'node:assert/strict';
import {createAccountRegistration} from '@nikitiniu5-21/auth-core/accounts';
import {createSessionService} from '@nikitiniu5-21/auth-core/sessions';
import {verifyPassword} from '@nikitiniu5-21/auth-core';

test('synthetic registration and session lifecycle',async()=>{
 const applicationId='pilot',accounts=new Map(),sessions=new Map();
 const store={create:async r=>{if(accounts.has(r.login))return false;accounts.set(r.login,{...r});return true;}};
 const registration=createAccountRegistration({applicationId,store,policy:{mode:'open',allowAdminCreation:false}});
 const input={login:'Pilot.User',password:'synthetic-password-only'};
 const result=await registration.register(input,{channel:'self'});
 assert.equal(result.created,true);
 assert.equal(result.account.status,'pending');
 assert.equal(result.account.login,'pilot.user');
 assert.equal('passwordHash' in result.account,false);
 assert.equal((await registration.register(input,{channel:'self'})).created,false);
 const account=accounts.get('pilot.user');
 assert.equal(await verifyPassword(input.password,account.passwordHash),true);
 let now=1000;
 const service=createSessionService({applicationId,ttlSeconds:60,now:()=>now,store:{
  insert:async r=>{if(sessions.has(r.digest))throw Error('duplicate');sessions.set(r.digest,{...r});},
  find:async(app,digest)=>{const r=sessions.get(digest);return r?.applicationId===app?{...r,accountStatus:account.status}:null;},
  revoke:async(app,digest)=>{if(sessions.get(digest)?.applicationId===app)sessions.delete(digest);}
 }});
 // Direct issue is a trusted internal primitive, not a login endpoint.
 const pending=await service.issue(account.subjectId);
 assert.equal(await service.verify(pending.token),null);
 await service.revoke(pending.token);
 account.status='active'; // synthetic activation fixture, not production activation
 const active=await service.issue(account.subjectId);
 assert.equal((await service.verify(active.token)).subjectId,account.subjectId);
 await service.revoke(active.token);
 assert.equal(await service.verify(active.token),null);
 const expiring=await service.issue(account.subjectId);
 now+=60;
 assert.equal(await service.verify(expiring.token),null);
});
