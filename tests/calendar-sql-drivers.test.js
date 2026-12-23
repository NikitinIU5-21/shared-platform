import test from 'node:test';
import assert from 'node:assert/strict';
import {createPostgresCalendarDriver} from '../packages/calendar-core/sql-drivers.js';
for(const mode of ['success','failure','rollback failure'])test('PostgreSQL transaction '+mode,async()=>{
 const calls=[];const c={async query(sql,p){calls.push(sql);if(sql==='ROLLBACK'&&mode==='rollback failure')throw Error('rollback');return {rows:[],rowCount:1};},release(destroy){calls.push(destroy?'destroy':'release');}};
 const d=createPostgresCalendarDriver({connect:async()=>c});
 const run=()=>d.transaction(async tx=>{await tx.execute('SELECT ?', [1]);if(mode!=='success')throw Error('operation');return 42;});
 if(mode==='success')assert.equal(await run(),42);else await assert.rejects(run(),/operation/);
 assert.deepEqual(calls,['BEGIN ISOLATION LEVEL READ COMMITTED','SELECT $1',mode==='success'?'COMMIT':'ROLLBACK',mode==='rollback failure'?'destroy':'release']);
});
