import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createMaxTransport,createMaxBoundTransport,createMaxLinkCodeSender,createMaxWebhookVerifier,createMaxWebhookSubscription} from '@nikitiniu5-21/notification-core/max-transport';
import {createMaxLink} from '@nikitiniu5-21/notification-core/max-link';
test('MAX transport uses official HTTPS endpoint, Authorization header and validates returned dialog',async()=>{
  const calls=[],token='synthetic-max-access-token-123456';
  const send=createMaxTransport({accessToken:token,fetchImpl:async(url,opts)=>{
    calls.push({url,opts});
    return new Response(JSON.stringify({message:{body:{mid:'message-1'},recipient:{chat_type:'dialog',user_id:12345}}}),{status:200});
  }});
  const m={channel:'max',destination:'12345',subject:'Reminder',body:'Practice tomorrow',kind:'reminder'};
  assert.equal(await send(m),true);
  const u=new URL(calls[0].url);
  assert.equal(u.origin,'https://platform-api2.max.ru');assert.equal(u.pathname,'/messages');
  assert.equal(u.searchParams.get('user_id'),'12345');assert.equal(u.searchParams.get('disable_link_preview'),'true');
  assert.equal(calls[0].opts.headers.authorization,token);assert.equal(calls[0].opts.redirect,'error');
  assert.deepEqual(JSON.parse(calls[0].opts.body),{text:'Reminder\n\nPractice tomorrow'});
  assert.equal('format' in JSON.parse(calls[0].opts.body),false);
  for(const destination of ['@user','-123','0','9007199254740991','123\n'])assert.equal(await send({...m,destination}),false);
  assert.equal(await send({...m,kind:'contact_verification'}),false);
  assert.equal(await send({...m,body:'bad\r\nheader'}),false);
  assert.equal(calls.length,1);
});
test('MAX transport fails closed on provider errors and recipient mismatch',async()=>{
  const token='synthetic-max-access-token-123456',m={channel:'max',destination:'12345',subject:'Reminder',body:'Practice tomorrow',kind:'reminder'};
  const fail=createMaxTransport({accessToken:token,fetchImpl:async()=>new Response('{"code":"chat.denied"}',{status:403})});
  assert.equal(await fail(m),false);
  const mismatch=createMaxTransport({accessToken:token,fetchImpl:async()=>new Response(JSON.stringify({message:{body:{mid:'m'},recipient:{chat_type:'dialog',user_id:9}}}),{status:200})});
  assert.equal(await mismatch(m),false);
});
test('MAX enrollment code sender is separate from generic notifications',async()=>{
  const calls=[],send=createMaxLinkCodeSender({accessToken:'synthetic-max-access-token-123456',fetchImpl:async(url,opts)=>{
    calls.push({url,opts});return new Response(JSON.stringify({message:{body:{mid:'code-1'},recipient:{chat_type:'dialog',user_id:12345}}}),{status:200});
  }});
  assert.equal(await send({userId:'12345',code:'001234'}),true);
  assert.match(JSON.parse(calls[0].opts.body).text,/001234/);
  assert.equal(await send({userId:'@user',code:'001234'}),false);
  assert.equal(await send({userId:'12345',code:'12345'}),false);
  assert.equal(calls.length,1);
});
test('MAX webhook secret and subscription are validated',async()=>{
  const secret='x'.repeat(32),verify=createMaxWebhookVerifier(secret);
  assert.equal(verify(secret),true);assert.equal(verify('y'.repeat(32)),false);assert.equal(verify('x'),false);
  let request;
  const subscribe=createMaxWebhookSubscription({accessToken:'synthetic-max-access-token-123456',fetchImpl:async(url,opts)=>{
    request={url,opts};return new Response('{"success":true}',{status:200});
  }});
  assert.equal(await subscribe({webhookUrl:'https://example.test/max/webhook',secret}),true);
  assert.equal(request.url,'https://platform-api2.max.ru/subscriptions');
  assert.deepEqual(JSON.parse(request.opts.body),{url:'https://example.test/max/webhook',update_types:['bot_started','bot_stopped'],secret});
  assert.equal(await subscribe({webhookUrl:'http://example.test/hook',secret}),false);
});
test('MAX bound transport fails closed after a bot is stopped',async()=>{
  let active=true;const calls=[],token='synthetic-max-access-token-123456';
  const send=createMaxBoundTransport({accessToken:token,isDestinationActive:async userId=>active&&userId==='12345',
    fetchImpl:async(url,opts)=>{calls.push({url,opts});return new Response(JSON.stringify({message:{body:{mid:'bound-1'},recipient:{chat_type:'dialog',user_id:12345}}}),{status:200});}});
  const message={channel:'max',destination:'12345',subject:'Reminder',body:'Practice tomorrow',kind:'reminder'};
  assert.equal(await send(message),true);
  active=false;
  assert.equal(await send(message),false);
  assert.equal(calls.length,1);
  const unavailable=createMaxBoundTransport({accessToken:token,isDestinationActive:async()=>{throw new Error('store unavailable');},
    fetchImpl:async()=>{throw new Error('must not send');}});
  assert.equal(await unavailable(message),false);
});
test('MAX bot_started deep link requires authenticated webhook and original reauthenticated app session',async()=>{
  let now=1000,row=null,binding=null;
  const store={
    async begin(c){row={...c,expiresAt:now+c.ttlSeconds,tries:5};return {expiresAt:row.expiresAt};},
    async claim(c){if(!row||row.expiresAt<=now||row.codeDigest||['applicationId','botId','attemptId'].some(k=>row[k]!==c[k]))return false;Object.assign(row,c);return true;},
    async confirm(c){if(!row||row.expiresAt<=now||row.tries<=0||!row.codeDigest||['applicationId','botId','attemptId','subjectId','sessionDigest'].some(k=>row[k]!==c[k]))return false;
      row.tries--;if(row.codeDigest!==c.codeDigest)return false;binding=row.userId;row=null;return true;},
    async revokeByUserId(userId){if(binding===userId)binding=null;if(row?.userId===userId){row.tries=0;row.userId=null;row.codeDigest=null;}return true;}
  };
  const secret='x'.repeat(32),svc=createMaxLink({store,applicationId:'demo',botUsername:'DemoBot',botId:123,webhookSecret:secret,codeKey:Buffer.alloc(32,8)});
  const ctx={subjectId:'user',sessionBinding:'a'.repeat(64),sessionVerified:true,reauthenticated:true,confirmed:true};
  assert.deepEqual(await svc.begin({...ctx,reauthenticated:false}),{issued:false});
  const issued=await svc.begin(ctx),token=new URL(issued.url).searchParams.get('start');
  assert.equal(new URL(issued.url).origin,'https://max.ru');assert.equal(token.length,64);assert.notEqual(token,issued.attemptId);
  const update={update_type:'bot_started',timestamp:1000000,chat_id:12345,user:{user_id:12345,is_bot:false},payload:token};
  assert.deepEqual(await svc.claim(update,'z'.repeat(32)),{claimed:false});
  assert.deepEqual(await svc.claim({...update,update_type:'message_created'},secret),{claimed:false});
  assert.deepEqual(await svc.claim({...update,user:{...update.user,is_bot:true}},secret),{claimed:false});
  const claimed=await svc.claim(update,secret);
  assert.equal(claimed.claimed,true);assert.match(claimed.code,/^[0-9]{6}$/);assert.equal(binding,null);
  assert.deepEqual(await svc.claim(update,secret),{claimed:false});
  const proof={attemptId:issued.attemptId,code:claimed.code};
  assert.deepEqual(await svc.confirm(proof,{...ctx,sessionBinding:'b'.repeat(64)}),{linked:false});
  assert.deepEqual(await svc.confirm(proof,{...ctx,subjectId:'other'}),{linked:false});
  assert.deepEqual(await svc.confirm(proof,{...ctx,confirmed:false}),{linked:false});
  assert.deepEqual(await svc.confirm(proof,ctx),{linked:true});assert.equal(binding,'12345');
  assert.deepEqual(await svc.confirm(proof,ctx),{linked:false});
  const stopped={update_type:'bot_stopped',timestamp:1000000,chat_id:12345,user:{user_id:12345,is_bot:false}};
  assert.deepEqual(await svc.stop(stopped,'z'.repeat(32)),{processed:false});
  assert.deepEqual(await svc.stop({...stopped,user:{...stopped.user,is_bot:true}},secret),{processed:false});
  assert.deepEqual(await svc.stop(stopped,secret),{processed:true});assert.equal(binding,null);
  assert.deepEqual(await svc.stop(stopped,secret),{processed:true});
  const next=await svc.begin(ctx);now+=600;
  const expiredToken=new URL(next.url).searchParams.get('start');
  assert.deepEqual(await svc.claim({...update,payload:expiredToken},secret),{claimed:false});
});
