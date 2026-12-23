import test from 'node:test';
import assert from 'node:assert/strict';
import {createCalendarReminderHandler} from '../packages/calendar-core/reminders.js';
import {createNotificationService} from '../packages/notification-core/index.js';
test('calendar prepares reminders for existing queue without direct delivery',async()=>{
 const jobs=new Map(),ctx={workspaceId:'synthetic',actorId:'worker'};
 const booking={id:'booking-1',revision:1,status:'active',contactId:'contact-1',start:'2027-01-04T10:00:00.000Z'};
 const notification=createNotificationService({applicationName:'Test',transports:{email:()=>{throw Error('Unexpected direct delivery');}}});
 const remind=createCalendarReminderHandler({calendar:{get:async()=>booking},notification,queue:{enqueue:async job=>{jobs.set(job.idempotencyKey,job.message);return {accepted:true};}},resolveDestination:async()=>({channel:'email',destination:'test@example.invalid'}),now:()=>Date.parse('2027-01-01T00:00:00Z')});
 await remind(ctx,{bookingId:booking.id,revision:1});await remind(ctx,{bookingId:booking.id,revision:1});
 assert.equal(jobs.size,1);
 assert.equal([...jobs.values()][0].kind,'reminder');
 booking.status='cancelled';
 assert.equal((await remind(ctx,{bookingId:booking.id,revision:1})).accepted,false);
 assert.equal(jobs.size,1);
});
