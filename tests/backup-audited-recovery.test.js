import test from 'node:test';
import assert from 'node:assert/strict';
import {createAuditedBackupRecovery} from '../packages/backup-core/audited-recovery.js';
test('records start and staging without claiming verified restore',async()=>{
 const events=[];const result={status:'staged',restoreVerified:false};
 const run=createAuditedBackupRecovery({restore:async()=>result,record:async v=>{events.push(v.outcome);return {status:'recorded'};}});
 assert.equal(await run({}),result);assert.deepEqual(events,['started','staged']);
});
test('duplicate start or unavailable audit prevents restore',async()=>{
 for(const record of [async()=>({status:'existing'}),async()=>{throw Error('offline');}]){
 const run=createAuditedBackupRecovery({record,restore:async()=>assert.fail('restore entered')});
 await assert.rejects(run({}));
 }
});
test('failed restore records failure; failed final audit requires reconciliation',async()=>{
 const events=[];const run=createAuditedBackupRecovery({restore:async()=>{throw Error('fixture');},record:async v=>{events.push(v.outcome);return {status:'recorded'};}});
 await assert.rejects(run({}),/fixture/);assert.deepEqual(events,['started','failed']);
 const other=createAuditedBackupRecovery({restore:async()=>({status:'staged',restoreVerified:false}),record:async v=>{if(v.outcome==='staged')throw Error('offline');return {status:'recorded'};}});
 await assert.rejects(other({}),/reconcile/);
});
