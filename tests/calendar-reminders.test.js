import test from 'node:test';
import assert from 'node:assert/strict';
import {createCalendarReminderHandler} from '../packages/calendar-core/reminders.js';
import {createNotificationService} from '../packages/notification-core/index.js';
test('calendar reminders use Notification Core and suppress stale bookings',async()=>{
 const ctx={workspaceId:'synthetic',actorId:'worker'},sent=[];
 let b={id:'booking',status:'active',revision:1,contactId:'contact',start:'2027-01-01T10:00:00.000Z'};
 const notification=createNotificationService({applicationName:'Synthetic',transports:{email:async m=>{sent.push(m);return true;}}});
 const remind=createCalendarReminderHandler({calendar:{get:async(c,id)=>{assert.equal(c,ctx);return id===b?.id?b:null;}},notification,resolveDestination:async(c,id)=>{assert.equal(c,ctx);assert.equal(id,'contact');return {channel:'email',destination:'test@example.invalid'};},now:()=>Date.parse('2027-01-01T09:00:00Z')});
 assert.equal((await remind(ctx,{bookingId:'booking',revision:1})).accepted,true);
 assert.equal(sent[0].kind,'reminder');
 assert.equal((await remind(ctx,{bookingId:'booking',revision:2})).reason,'stale_booking');
 b={...b,status:'cancelled'};
 assert.equal((await remind(ctx,{bookingId:'booking',revision:1})).reason,'stale_booking');
 b={...b,status:'active',start:'2027-01-01T08:00:00Z'};
 assert.equal((await remind(ctx,{bookingId:'booking',revision:1})).reason,'stale_booking');
 assert.equal((await remind(ctx,{bookingId:'missing',revision:1})).reason,'stale_booking');
 assert.equal(sent.length,1);
});
