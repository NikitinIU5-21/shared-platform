import test from 'node:test';
import assert from 'node:assert/strict';
import {expandWeekly} from '../packages/calendar-core/recurrence.js';
test('weekly local time survives DST transition',()=>{
 const rows=expandWeekly({localStart:'2027-03-22T16:00',timeZone:'Europe/Berlin',count:3,durationMinutes:60});
 assert.deepEqual(rows.map(r=>r.start),['2027-03-22T15:00:00.000Z','2027-03-29T14:00:00.000Z','2027-04-05T14:00:00.000Z']);
 assert.equal(rows[1].end,'2027-03-29T15:00:00.000Z');
});
test('recurrence rejects ambiguous and missing local times',()=>{
 const options={timeZone:'Europe/Berlin',count:1,durationMinutes:60};
 for(const localStart of ['2027-03-28T02:30','2027-10-31T02:30'])assert.throws(()=>expandWeekly({...options,localStart}),/Ambiguous or nonexistent/);
 assert.throws(()=>expandWeekly({...options,localStart:'2027-02-30T10:00'}),/Invalid local date/);
 assert.throws(()=>expandWeekly({...options,localStart:'2027-01-01T10:00',count:53}),/Invalid recurrence/);
});
