import {test} from 'node:test';
import assert from 'node:assert/strict';
import {runDisplayNameMigrationBatch} from '../packages/crm-core/run-display-name-migration.js';
test('migration runner releases exclusive lease even when maintenance is lost',async()=>{
 const scope={applicationId:'fixture',workspaceId:'studio',actorId:'staff'};
 let released=0,reads=0,held=false;
 const barrier={async acquireExclusive(request){assert.equal(request.workspaceId,scope.workspaceId);assert.equal(request.applicationId,scope.applicationId);return {assertHeld:()=>held,release:async()=>{released++;}};}};
 const store={list:async()=>{reads++;return {entries:[],done:true,nextAfter:null};},replaceDisplayName:async()=>{throw new Error('unexpected write');}};
 const codec={seal:async()=>{throw new Error('unexpected seal');},open:async()=>{throw new Error('unexpected open');}};
 const args={barrier,scope,store,codec};
 await assert.rejects(runDisplayNameMigrationBatch(args),/maintenance/);
 assert.equal(reads,0);assert.equal(released,1);
 held=true;
 assert.deepEqual(await runDisplayNameMigrationBatch(args),{migrated:0,verified:0,done:true,nextAfter:null});
 assert.equal(released,2);
 store.list=async()=>{throw new Error('fixture failure');};
 await assert.rejects(runDisplayNameMigrationBatch(args),/fixture failure/);
 assert.equal(released,3);
});
