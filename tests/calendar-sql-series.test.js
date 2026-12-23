import test from 'node:test';
import assert from 'node:assert/strict';
import {createSqlCalendarStore} from '../packages/calendar-core/sql-store.js';
test('SQL series uses one transaction and propagates later conflict',async()=>{
 let committed=[],transactions=0,rollbacks=0;
 const driver={async transaction(fn){transactions++;const pending=[];try{const result=await fn({
 async query(sql,p){if(sql.includes('FOR UPDATE'))return [{availability_configured:false}];if(sql.includes("status='active'"))return p[3]==='2027-01-11T11:00:00.000Z'?[{id:'existing'}]:[];throw Error('Unexpected query');},
 async execute(sql,p){assert.match(sql,/INSERT INTO calendar_bookings/);pending.push(p[2]);return 1;}
 });committed.push(...pending);return result;}catch(e){rollbacks++;throw e;}}};
 const store=createSqlCalendarStore(driver),s={applicationId:'app',workspaceId:'test'};
 const booking=(id,day)=>({id,resourceId:'room',contactId:null,start:'2027-01-'+day+'T10:00:00.000Z',end:'2027-01-'+day+'T11:00:00.000Z',status:'active',revision:1});
 await assert.rejects(store.bookSeries(s,[booking('a','04'),booking('b','11')]),/Booking conflict/);
 assert.equal(transactions,1);assert.equal(rollbacks,1);assert.deepEqual(committed,[]);
 await store.bookSeries(s,[booking('a','04'),booking('c','18')]);
 assert.deepEqual(committed,['a','c']);assert.equal(transactions,2);
});
