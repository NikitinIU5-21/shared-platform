import test from 'node:test';
import assert from 'node:assert/strict';
import {createPostgresBackupDisasterAudit} from '../packages/backup-core/postgres-disaster-audit.js';
const input={applicationId:'fixture',environment:'test',backupId:'a'.repeat(64),attemptId:'b'.repeat(64),outcome:'failed'};
function fixture(allowed=true){
 const rows=new Map();
 const pool={async query(sql,p){const key=JSON.stringify(p.slice(0,3));if(sql.startsWith('INSERT')){if(rows.has(key))return {rowCount:0};rows.set(key,{event_type:p[3],subject_id:p[4],actor_ref:p[5]});return {rowCount:1};}return {rowCount:rows.has(key)?1:0,rows:rows.has(key)?[rows.get(key)]:[]};}};
 return {rows,record:createPostgresBackupDisasterAudit({pool,authorize:async()=>allowed})};
}
test('same attempt and outcome is idempotent; new attempt and outcome are distinct',async()=>{
 const f=fixture();const first=await f.record(input);assert.equal(first.status,'recorded');
 assert.deepEqual(await f.record(input),{eventId:first.eventId,status:'existing'});
 assert.notEqual((await f.record({...input,attemptId:'c'.repeat(64)})).eventId,first.eventId);
 assert.notEqual((await f.record({...input,outcome:'started'})).eventId,first.eventId);
 assert.equal(f.rows.size,3);
});
test('rejects conflicting actor, unauthorized or malformed events',async()=>{
 const f=fixture();await f.record(input);
 await assert.rejects(f.record({...input,actorRef:'d'.repeat(64)}),/conflict/);
 await assert.rejects(fixture(false).record(input),/denied/);
 await assert.rejects(f.record({...input,outcome:'arbitrary secret'}),/Invalid/);
});
