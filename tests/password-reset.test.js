import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createPasswordReset} from '@nikitiniu5-21/auth-core/password-reset';
import {verifyPassword,sessionTokenDigest} from '@nikitiniu5-21/auth-core';

test('authorized reset, app isolation, replacement, expiry, replay and atomic revocation',async()=>{
  let now=1700000000, active=true, current=null, hash=null, sessions=2, rejectCommit=false;
  const store={
    async replaceReset(record){if(!active||record.applicationId!=='app'||record.subjectId!=='user')return false; current={...record};return true;},
    async findReset(app,digest){return current?.applicationId===app&&current.digest===digest?{...current}:null;},
    async consumeAndReset(cmd){
      if(rejectCommit||!active||!current||current.applicationId!==cmd.applicationId||current.subjectId!==cmd.subjectId||current.digest!==cmd.digest||current.expiresAt<=now)return false;
      hash=cmd.passwordHash;current=null;sessions=0;return true;
    }
  };
  const make=applicationId=>createPasswordReset({store,applicationId,ttlSeconds:60,now:()=>now});
  const a=make('app'), b=make('other'), auth={recoveryAuthorized:true}, password='synthetic new passphrase';
  assert.equal(await a.issue('user',{recoveryAuthorized:'true'}),null);
  assert.equal(await b.issue('user',auth),null);
  const old=await a.issue('user',auth);
  const first=await a.issue('user',auth);
  assert.equal(current.digest,sessionTokenDigest(first.token));
  assert.equal(Object.values(current).includes(first.token),false);
  assert.deepEqual(await a.redeem({token:old.token,newPassword:password}),{reset:false});
  assert.deepEqual(await b.redeem({token:first.token,newPassword:password}),{reset:false});
  now+=60;
  assert.deepEqual(await a.redeem({token:first.token,newPassword:password}),{reset:false});
  const next=await a.issue('user',auth);
  await assert.rejects(a.redeem({token:next.token,newPassword:'short'}));
  rejectCommit=true;
  assert.deepEqual(await a.redeem({token:next.token,newPassword:password}),{reset:false});
  assert.equal(sessions,2);
  rejectCommit=false;
  const results=await Promise.all([a.redeem({token:next.token,newPassword:password}),a.redeem({token:next.token,newPassword:password})]);
  assert.equal(results.filter(r=>r.reset).length,1);
  assert.equal(sessions,0);
  assert.ok(await verifyPassword(password,hash));
  assert.deepEqual(await a.redeem({token:next.token,newPassword:password}),{reset:false});
  active=false;assert.equal(await a.issue('user',auth),null);
});
