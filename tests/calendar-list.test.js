import test from 'node:test';
import assert from 'node:assert/strict';
import {createCalendarService,createMemoryCalendarStore} from '../packages/calendar-core/index.js';
test('schedule listing is scoped, ordered, bounded and authorized',async()=>{
 const store=createMemoryCalendarStore(),calendar=createCalendarService({applicationId:'app',store,authorize:(s)=>s.actorId==='worker'});
 const ctx={workspaceId:'one',actorId:'worker'},other={...ctx,workspaceId:'two'};
 const r=await calendar.createResource(ctx,{name:'Room'}),r2=await calendar.createResource(other,{name:'Room'});
 const book=(c,id,day)=>calendar.book(c,{resourceId:id,start:'2027-01-'+day+'T10:00:00Z',end:'2027-01-'+day+'T11:00:00Z'});
 await book(ctx,r.id,'12');const first=await book(ctx,r.id,'04');await book(other,r2.id,'03');
 const filter={start:'2027-01-01T00:00:00Z',end:'2027-02-01T00:00:00Z'};
 assert.equal((await calendar.list(ctx,filter)).length,2);
 assert.deepEqual(await calendar.list(ctx,{...filter,limit:1}),[first]);
 assert.deepEqual(await calendar.list(ctx,{...filter,resourceId:r2.id}),[]);
 await assert.rejects(calendar.list({...ctx,actorId:'denied'},filter),/Forbidden/);
 await assert.rejects(calendar.list(ctx,{...filter,limit:501}),/Invalid/);
});
