import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createTelegramLink} from '@nikitiniu5-21/notification-core/telegram-link';
test('one-time bot link needs authenticated private webhook and original web session',async()=>{
  let now=1000,row=null,binding=null;
  const store={
    async begin(c){row={...c,expiresAt:now+c.ttlSeconds,tries:5};return {expiresAt:row.expiresAt};},
    async claim(c){if(!row||row.expiresAt<=now||row.codeDigest||['applicationId','botId','attemptId'].some(k=>row[k]!==c[k]))return false;Object.assign(row,c);return true;},
    async confirm(c){if(!row||row.expiresAt<=now||row.tries<=0||!row.codeDigest||['applicationId','botId','attemptId','subjectId','sessionDigest'].some(k=>row[k]!==c[k]))return false;
      row.tries--;if(row.codeDigest!==c.codeDigest)return false;binding=row.chatId;row=null;return true;}
  };
  const secret='x'.repeat(32),svc=createTelegramLink({store,applicationId:'demo',botUsername:'DemoBot',botId:123,webhookSecret:secret,codeKey:Buffer.alloc(32,7)});
  const ctx={subjectId:'user',sessionBinding:'a'.repeat(64),sessionVerified:true,reauthenticated:true,confirmed:true};
  assert.deepEqual(await svc.begin({...ctx,reauthenticated:false}),{issued:false});
  const issued=await svc.begin(ctx),token=new URL(issued.url).searchParams.get('start');
  assert.equal(token.length,64);assert.notEqual(token,issued.attemptId);assert.ok(!JSON.stringify(row).includes(token));
  const update={message:{chat:{id:12345,type:'private'},from:{id:12345,is_bot:false},text:'/start '+token}};
  assert.deepEqual(await svc.claim(update,'z'.repeat(32)),{claimed:false});
  assert.deepEqual(await svc.claim({...update,message:{...update.message,chat:{id:12345,type:'group'}}},secret),{claimed:false});
  const claimed=await svc.claim(update,secret);
  assert.equal(claimed.claimed,true);assert.match(claimed.code,/^[0-9]{6}$/);assert.equal(binding,null);
  assert.deepEqual(await svc.claim(update,secret),{claimed:false});
  const proof={attemptId:issued.attemptId,code:claimed.code};
  assert.deepEqual(await svc.confirm(proof,{...ctx,sessionBinding:'b'.repeat(64)}),{linked:false});
  assert.deepEqual(await svc.confirm(proof,{...ctx,subjectId:'other'}),{linked:false});
  assert.deepEqual(await svc.confirm(proof,{...ctx,confirmed:false}),{linked:false});
  assert.deepEqual(await svc.confirm(proof,ctx),{linked:true});assert.equal(binding,'12345');
  assert.deepEqual(await svc.confirm(proof,ctx),{linked:false});
  const next=await svc.begin(ctx);now+=600;
  assert.deepEqual(await svc.claim({...update,message:{...update.message,text:'/start '+new URL(next.url).searchParams.get('start')}},secret),{claimed:false});
});
