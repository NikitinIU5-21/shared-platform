import test from 'node:test';
import assert from 'node:assert/strict';
import {createCalendarService,createMemoryCalendarStore} from '../packages/calendar-core/index.js';
const ctx={workspaceId:'synthetic',actorId:'tester'};
test('weekly series is all or nothing when a later occurrence conflicts',async()=>{
 const calendar=createCalendarService({applicationId:'test',store:createMemoryCalendarStore(),authorize:()=>true});
 const resource=await calendar.createResource(ctx,{name:'Room'});
 const rule={resourceId:resource.id,localStart:'2027-01-04T10:00',timeZone:'UTC',count:3,durationMinutes:60};
 const existing=await calendar.book(ctx,{resourceId:resource.id,start:'2027-01-11T10:00:00Z',end:'2027-01-11T11:00:00Z'});
 await assert.rejects(calendar.bookWeekly(ctx,rule),/Booking conflict/);
 await calendar.cancel(ctx,existing.id,existing.revision);
 const rows=await calendar.bookWeekly(ctx,rule);
 assert.equal(rows.length,3);
 assert.deepEqual(rows.map(r=>r.start),['2027-01-04T10:00:00.000Z','2027-01-11T10:00:00.000Z','2027-01-18T10:00:00.000Z']);
 for(const row of rows)assert.deepEqual(await calendar.get(ctx,row.id),row);
});
