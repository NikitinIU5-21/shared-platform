import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createNotificationService} from '@nikitiniu5-21/notification-core';
test('verification uses six digits, including leading zero, and returns acceptance only',async()=>{
  const sent=[];
  const svc=createNotificationService({applicationName:'Demo',now:()=>1000,transports:{email:async m=>{sent.push(m);return true;}}});
  assert.equal(await svc.deliverContactVerification({channel:'email',destination:'test@example.test',code:'012345',expiresAt:1600}),true);
  assert.match(sent[0].body,/012345/);
  assert.equal(sent[0].destination,'test@example.test');
  assert.deepEqual(await svc.send({channel:'email',to:'test@example.test',kind:'password_changed'}),{accepted:true});
  for(const code of ['12345','12345678','12a456'])await assert.rejects(svc.deliverContactVerification({channel:'email',destination:'test@example.test',code,expiresAt:1600}));
  await assert.rejects(svc.deliverContactVerification({channel:'email',destination:'test@example.test',code:'012345',expiresAt:1000}));
  assert.equal(sent.length,2);
});
test('channel routing, generic errors, disabled routes, no fallback',async()=>{
  const sent=[];
  const svc=createNotificationService({applicationName:'Demo',locale:'en',transports:{phone:async()=>{throw Error('private upstream details');},telegram:async m=>{sent.push(m);return true;},max:async m=>{sent.push(m);return false;}}});
  const data={title:'Reminder',body:'Practice tomorrow'};
  assert.deepEqual(await svc.send({channel:'phone',to:'+12025550100',kind:'reminder',data}),{accepted:false,reason:'delivery_failed'});
  assert.deepEqual(await svc.send({channel:'email',to:'test@example.test',kind:'system',data}),{accepted:false,reason:'channel_disabled'});
  assert.deepEqual(await svc.send({channel:'telegram',to:'12345',kind:'reminder',data}),{accepted:true});
  assert.deepEqual(await svc.send({channel:'max',to:'user-123',kind:'system',data}),{accepted:false,reason:'delivery_failed'});
  assert.equal(sent.length,2);
  assert.equal(sent[0].subject,'Demo: Reminder');
  await assert.rejects(svc.send({channel:'telegram',to:'@username',kind:'system',data}));
  await assert.rejects(svc.send({channel:'telegram',to:'12345',kind:'contact_verification',data:{code:'123456',expiresAt:1600}}));
  await assert.rejects(svc.send({channel:'max',to:'user-123',kind:'reminder',data:{title:'bad\r\nheader',body:'test'}}));
  assert.equal(sent.length,2);
});

test('password reset links are sent directly over verified email or phone only',async()=>{
  const sent=[];
  const svc=createNotificationService({applicationName:'Demo',now:()=>1000,transports:{
    email:async m=>{sent.push(m);return true;},phone:async m=>{sent.push(m);return true;}
  }});
  const message={channel:'email',destination:'member@example.test',resetUrl:'https://app.example.test/reset?token='+('a'.repeat(64)),expiresAt:1600};
  assert.equal(await svc.deliverPasswordReset(message),true);
  assert.equal(sent[0].kind,'password_reset');
  assert.match(sent[0].body,/https:\/\/app\.example\.test\/reset\?token=/);
  assert.equal(await svc.deliverPasswordReset({...message,channel:'phone',destination:'+12025550100'}),true);
  await assert.rejects(svc.deliverPasswordReset({...message,channel:'telegram',destination:'12345'}));
  for(const resetUrl of ['http://app.example.test/reset','https://user:pass@app.example.test/reset','https://app.example.test/reset#token','https://app.example.test/reset'+String.fromCharCode(13,10)+'Bcc:x@y.test'])
    await assert.rejects(svc.deliverPasswordReset({...message,resetUrl}));
  await assert.rejects(svc.deliverPasswordReset({...message,expiresAt:1000}));
  assert.equal(sent.length,2);
});
