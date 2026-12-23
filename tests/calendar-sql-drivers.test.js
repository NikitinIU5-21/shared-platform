import test from 'node:test';
import assert from 'node:assert/strict';
import {createPostgresCalendarDriver,createMysqlCalendarDriver} from '../packages/calendar-core/sql-drivers.js';
for(const mode of ['success','failure','rollback failure'])test('PostgreSQL transaction '+mode,async()=>{
 const calls=[];const c={async query(sql,p){calls.push(sql);if(sql==='ROLLBACK'&&mode==='rollback failure')throw Error('rollback');return {rows:[],rowCount:1};},release(destroy){calls.push(destroy?'destroy':'release');}};
 const d=createPostgresCalendarDriver({connect:async()=>c});
 const run=()=>d.transaction(async tx=>{await tx.execute('SELECT ?', [1]);if(mode!=='success')throw Error('operation');return 42;});
 if(mode==='success')assert.equal(await run(),42);else await assert.rejects(run(),/operation/);
 assert.deepEqual(calls,['BEGIN ISOLATION LEVEL READ COMMITTED','SELECT $1',mode==='success'?'COMMIT':'ROLLBACK',mode==='rollback failure'?'destroy':'release']);
});

for(const mode of ['success','failure','rollback failure'])test('MySQL transaction '+mode,async()=>{
 const calls=[];const c={async query(sql){calls.push(sql);},async beginTransaction(){calls.push('begin');},async execute(sql,p){calls.push(sql);assert.deepEqual(p,[1]);return [{affectedRows:1}];},async commit(){calls.push('commit');},async rollback(){calls.push('rollback');if(mode==='rollback failure')throw Error('rollback');},release(){calls.push('release');},destroy(){calls.push('destroy');}};
 const d=createMysqlCalendarDriver({getConnection:async()=>c});
 const run=()=>d.transaction(async tx=>{assert.equal(await tx.execute('SELECT ?', [1]),1);if(mode!=='success')throw Error('operation');return 42;});
 if(mode==='success')assert.equal(await run(),42);else await assert.rejects(run(),/operation/);
 assert.deepEqual(calls,["SET time_zone = '+00:00'",'SET TRANSACTION ISOLATION LEVEL READ COMMITTED','begin','SELECT ?',mode==='success'?'commit':'rollback',mode==='rollback failure'?'destroy':'release']);
});
