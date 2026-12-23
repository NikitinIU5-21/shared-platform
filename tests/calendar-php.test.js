import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {expandWeekly} from '../packages/calendar-core/recurrence.js';
const php=spawnSync('php',['-v']);
test('PHP calendar syntax and recurrence parity',{skip:php.error?.code==='ENOENT'},()=>{
 for(const file of ['CalendarService.php','PdoCalendarStore.php','Recurrence.php']){
  const r=spawnSync('php',['-l','packages/calendar-core/php/'+file],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);
 }
 const fixtures=[
 {localStart:'2027-03-22T16:00',timeZone:'Europe/Berlin',count:3,durationMinutes:60},
 {localStart:'2027-01-04T10:00',timeZone:'Asia/Kolkata',count:2,durationMinutes:45},
 {localStart:'2027-03-28T02:30',timeZone:'Europe/Berlin',count:1,durationMinutes:60},
 {localStart:'2027-10-31T02:30',timeZone:'Europe/Berlin',count:1,durationMinutes:60}
 ];
 const script=String.raw`require 'packages/calendar-core/php/Recurrence.php'; $out=[]; foreach(json_decode(stream_get_contents(STDIN),true) as $f){try{$out[]=SharedPlatform\Calendar\expandWeekly(...$f);}catch(RangeException $e){$out[]='invalid local time';}} echo json_encode($out);`;
 const r=spawnSync('php',['-r',script],{input:JSON.stringify(fixtures),encoding:'utf8'});assert.equal(r.status,0,r.stderr);
 const expected=fixtures.map(f=>{try{return expandWeekly(f);}catch(e){if(e instanceof RangeError)return 'invalid local time';throw e;}});
 assert.deepEqual(JSON.parse(r.stdout),expected);
});
