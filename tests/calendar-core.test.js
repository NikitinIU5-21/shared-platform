import test from 'node:test';
import assert from 'node:assert/strict';
import {createCalendarService,createMemoryCalendarStore} from '../packages/calendar-core/index.js';
test('calendar scoped booking lifecycle and conflict prevention',async()=>{
 const store=createMemoryCalendarStore(),ctx={workspaceId:'studio',actorId:'teacher'},other={...ctx,workspaceId:'other'};
 const service=createCalendarService({applicationId:'synthetic',store,authorize:()=>true});
 const resource=await service.createResource(ctx,{name:'Teacher'});
 const input={resourceId:resource.id,start:'2027-01-01T10:00:00Z',end:'2027-01-01T11:00:00Z'};
 const b=await service.book(ctx,input);
 await assert.rejects(service.book(ctx,input),/Booking conflict/);
 await assert.rejects(service.book(other,input),/Resource not found/);
 assert.equal(await service.get(other,b.id),null);
 const otherApp=createCalendarService({applicationId:'other',store,authorize:()=>true});
 assert.equal(await otherApp.get(ctx,b.id),null);
 await service.book(ctx,{...input,start:input.end,end:'2027-01-01T12:00:00Z'});
 await assert.rejects(service.cancel(ctx,b.id,2),/Booking conflict/);
 assert.equal((await service.cancel(ctx,b.id,1)).status,'cancelled');
 assert.equal((await service.book(ctx,input)).status,'active');
});
test('calendar denies unauthorized and malformed intervals',async()=>{
 const store=createMemoryCalendarStore(),ctx={workspaceId:'studio',actorId:'teacher'};
 const denied=createCalendarService({applicationId:'synthetic',store,authorize:()=>false});
 await assert.rejects(denied.createResource(ctx,{name:'Teacher'}),/Forbidden/);
 const service=createCalendarService({applicationId:'synthetic',store,authorize:()=>true});
 const r=await service.createResource(ctx,{name:'Teacher'});
 await assert.rejects(service.book(ctx,{resourceId:r.id,start:'2027-01-01T11:00:00Z',end:'2027-01-01T10:00:00Z'}),/Invalid interval/);
 await assert.rejects(service.book(ctx,{resourceId:r.id,start:'2027-01-01T10:00:00',end:'2027-01-01T11:00:00Z'}),/Invalid UTC instant/);
});

test('calendar availability windows are scoped and enforce full containment',async()=>{
 const store=createMemoryCalendarStore(),ctx={workspaceId:'studio',actorId:'teacher'},other={...ctx,workspaceId:'other'};
 const service=createCalendarService({applicationId:'synthetic',store,authorize:()=>true});
 const r=await service.createResource(ctx,{name:'Teacher'});
 const window={start:'2027-01-01T10:00:00Z',end:'2027-01-01T13:00:00Z'};
 await assert.rejects(service.setAvailability(other,r.id,[window]),/Resource not found/);
 await service.setAvailability(ctx,r.id,[window]);
 await assert.rejects(service.book(ctx,{resourceId:r.id,start:'2027-01-01T09:00:00Z',end:'2027-01-01T11:00:00Z'}),/Resource unavailable/);
 await assert.rejects(service.book(ctx,{resourceId:r.id,start:'2027-01-01T12:00:00Z',end:'2027-01-01T14:00:00Z'}),/Resource unavailable/);
 assert.equal((await service.book(ctx,{resourceId:r.id,...window})).status,'active');
 await service.setAvailability(ctx,r.id,[]);
 await assert.rejects(service.book(ctx,{resourceId:r.id,start:'2027-01-02T10:00:00Z',end:'2027-01-02T11:00:00Z'}),/Resource unavailable/);
});
