import {test} from 'node:test';
import assert from 'node:assert/strict';
import {hashPassword,sessionTokenDigest} from '@nikitiniu5-21/auth-core';
import {createPasswordLogin} from '@nikitiniu5-21/auth-core/password-login';

test('activation, generic failures, session digest, concurrent credential change',async()=>{
  const password='synthetic passphrase';
  const account={applicationId:'demo',subjectId:'user-1',login:'test.user',status:'pending',passwordHash:await hashPassword(password)};
  const sessions=[];
  let changeBeforeCommit=false;
  const store={
    async findByLogin(app,login){return app===account.applicationId&&login===account.login?{...account}:null;},
    async activatePending(app,subject){if(app!==account.applicationId||subject!==account.subjectId||account.status!=='pending')return false;account.status='active';return true;},
    async commitSessionIfCurrent(snapshot,session){
      if(changeBeforeCommit) account.status='disabled';
      if(account.status!=='active'||Object.entries(snapshot).some(([k,v])=>account[k]!==v)) return false;
      sessions.push(session);return true;
    }
  };
  const make=applicationId=>createPasswordLogin({store,applicationId,ttlSeconds:60,now:()=>1700000000});
  const auth=make('demo'), other=make('other');
  const input={login:'TEST.USER',password};
  assert.deepEqual(await auth.login(input),{authenticated:false});
  assert.equal(await auth.activate('user-1',{administratorAuthorized:'true'}),false);
  assert.equal(await other.activate('user-1',{administratorAuthorized:true}),false);
  assert.equal(await auth.activate('user-1',{administratorAuthorized:true}),true);
  assert.equal(await auth.activate('user-1',{administratorAuthorized:true}),false);
  for(const bad of [{...input,password:'wrong'},{...input,login:'unknown'}, {...input,login:'bad\n'}]) assert.deepEqual(await auth.login(bad),{authenticated:false});
  assert.deepEqual(await other.login(input),{authenticated:false});
  const success=await auth.login(input);
  assert.equal(success.authenticated,true);
  assert.equal(success.expiresAt,1700000060);
  assert.equal(sessions[0].digest,sessionTokenDigest(success.token));
  assert.equal(Object.values(sessions[0]).includes(success.token),false);
  assert.equal('passwordHash' in success,false);
  changeBeforeCommit=true;
  assert.deepEqual(await auth.login(input),{authenticated:false});
  assert.equal(sessions.length,1);
});
