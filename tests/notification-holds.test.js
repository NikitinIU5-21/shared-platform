import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createNotificationHolds} from '@nikitiniu5-21/notification-core/legal-holds';
test('notification holds require explicit authorization for each scoped operation',async()=>{
 const calls=[];const store={place:async c=>{calls.push(c);return {holdId:c.holdId};},release:async c=>{calls.push(c);return true;},list:async c=>{calls.push(c);return [];}};
 const holds=createNotificationHolds({applicationId:'app',store,authorize:c=>c.context==='admin'&&c.action!=='hold_release'});
 const input={jobId:'a'.repeat(64),context:'admin'};
 await assert.rejects(holds.place({...input,context:'user'}),/forbidden/);
 const placed=await holds.place(input);assert.match(placed.holdId,/^[a-f0-9]{64}$/);assert.equal(calls[0].applicationId,'app');
 await holds.list(input);await assert.rejects(holds.release({...input,holdId:placed.holdId}),/forbidden/);assert.equal(calls.length,2);
});
