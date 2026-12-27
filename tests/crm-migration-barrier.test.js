import {test} from 'node:test';
import assert from 'node:assert/strict';
import {runDisplayNameMigrationBatch} from '../packages/crm-core/run-display-name-migration.js';
test('migration runner requires an exclusive transaction and uses only its connection',async()=>{
 const scope={applicationId:'fixture',workspaceId:'studio',actorId:'staff'};
 let calls=0,held=false,released=0,fail=false;
 const db={async query(sql,args){assert.equal(held,true);assert.match(sql,/SELECT/);assert.deepEqual(args,['fixture','studio',null,51]);calls++;if(fail)throw Error('fixture failure');return {rows:[]};}};
 const barrier={async withExclusiveTransaction(s,work){assert.deepEqual(s,{...scope,purpose:'crm.displayName.migration'});held=true;try{return await work(db);}finally{held=false;released++;}}};
 const codec={seal:async()=>{throw new Error('unexpected seal');},open:async()=>{throw new Error('unexpected open');}};
 const opts={barrier,scope,engine:'postgresql',codec};
 await assert.rejects(runDisplayNameMigrationBatch({...opts,barrier:{acquireExclusive:()=>true}}),/transaction barrier/);
 await assert.rejects(runDisplayNameMigrationBatch({...opts,barrier:{withExclusiveTransaction:()=>{throw Error('maintenance busy');}}}),/maintenance busy/);
 assert.equal(calls,0);
 assert.deepEqual(await runDisplayNameMigrationBatch(opts),{migrated:0,verified:0,done:true,nextAfter:null});
 assert.equal(released,1);
 fail=true;await assert.rejects(runDisplayNameMigrationBatch(opts),/fixture failure/);
 assert.equal(released,2);assert.equal(held,false);
});
