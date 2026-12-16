import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createAccountRecovery} from '@nikitiniu5-21/auth-core/account-recovery';
import {createNotificationService} from '@nikitiniu5-21/notification-core';
import {createNotificationQueue} from '@nikitiniu5-21/notification-core/queue';

function fixture(){
  const sent=[],issued=[];
  const profileService={async getVerifiedContact(channel,contact){
    if(channel==='email'&&contact.toLowerCase()==='member@example.test')
      return {subjectId:'account-42',contactId:'contact-42',channel,value:'member@example.test'};
    return null;
  }};
  const passwordResetService={async issue(subjectId,context){
    assert.equal(subjectId,'account-42');assert.deepEqual(context,{recoveryAuthorized:true});
    const result={token:'a'.repeat(64),expiresAt:1700000900};issued.push(result);return result;
  }};
  const service=createAccountRecovery({profileService,passwordResetService,
    buildResetUrl:({token})=>'https://app.example.test/reset?token='+token,
    deliver:async message=>{sent.push(message);return true;}});
  return {service,sent,issued};
}
test('recovery sends a one-time reset link only to a verified stored contact',async()=>{
  const {service,sent,issued}=fixture();
  const response=await service.request({channel:'email',contact:'MEMBER@example.test'});
  assert.deepEqual(response,{requested:true});
  assert.equal(issued.length,1);assert.equal(sent.length,1);
  assert.equal(sent[0].destination,'member@example.test');
  assert.match(sent[0].resetUrl,/^https:\/\/app\.example\.test\/reset\?token=/);
  assert.equal('token' in response,false);
  assert.equal('subjectId' in response,false);
});
test('unknown, unverified, malformed and unsupported contacts have identical public responses',async()=>{
  const {service,sent,issued}=fixture();
  const requests=[
    {channel:'email',contact:'unknown@example.test'},
    {channel:'phone',contact:'+12025550100'},
    {channel:'telegram',contact:'12345'},
    {channel:'email',contact:'bad\\nvalue'},
    {channel:'email',contact:'x'.repeat(300)}
  ];
  const responses=await Promise.all(requests.map(input=>service.request(input)));
  for(const response of responses)assert.deepEqual(response,{requested:true});
  assert.equal(sent.length,0);assert.equal(issued.length,0);
});
test('delivery failure does not reveal account existence or reset token',async()=>{
  const {service:base}=fixture();
  const service=createAccountRecovery({
    profileService:{getVerifiedContact:async()=>({subjectId:'account-42',contactId:'contact-42',channel:'email',value:'member@example.test'})},
    passwordResetService:{issue:async()=>({token:'b'.repeat(64),expiresAt:1700000900})},
    buildResetUrl:({token})=>'https://app.example.test/reset?token='+token,
    deliver:async()=>{throw new Error('provider private response');}
  });
  assert.deepEqual(await service.request({channel:'email',contact:'member@example.test'}),{requested:true});
  assert.ok(base);
});
test('recovery rejects unsafe reset URL configuration and never sends it',async()=>{
  for(const url of ['http://app.example.test/reset','https://user:pass@app.example.test/reset','https://app.example.test/reset#token','https://app.example.test/reset'+String.fromCharCode(13,10)+'Bcc:x@y.test']){
    const service=createAccountRecovery({profileService:{getVerifiedContact:async()=>({subjectId:'account-42',channel:'email',value:'member@example.test'})},
      passwordResetService:{issue:async()=>({token:'c'.repeat(64),expiresAt:1700000900})},
      buildResetUrl:()=>url,deliver:async()=>{throw Error('must not be called');}});
    await assert.rejects(service.request({channel:'email',contact:'member@example.test'}));
  }
});

test('password reset messages cannot enter the durable notification queue',async()=>{
  const notification=createNotificationService({applicationName:'Demo',now:()=>1000,transports:{}});
  const message=notification.prepare({channel:'email',to:'member@example.test',kind:'password_reset',
    data:{resetUrl:'https://app.example.test/reset?token='+('d'.repeat(64)),expiresAt:1600}});
  const queue=createNotificationQueue({store:{enqueue:async()=>{},claim:async()=>null,acknowledge:async()=>true,retry:async()=>true,fail:async()=>true,listHistory:async()=>[],pruneHistory:async()=>0},
    applicationId:'demo-app',activeKeyId:'k1',getEncryptionKey:()=>Buffer.alloc(32,1),lookupKey:Buffer.alloc(32,2),
    providerScopes:{email:'smtp-primary'},minIntervalMs:{email:0}});
  await assert.rejects(queue.enqueue({idempotencyKey:'recovery-1',message}),TypeError);
});
