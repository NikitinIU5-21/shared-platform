import test from 'node:test';
import assert from 'node:assert/strict';
import {createPostgresControlMaintenanceBarrier,readPostgresControlAudit,readPostgresPreservationHolds} from '../packages/backup-core/postgres-control-adapters.js';
const scope={applicationId:'synthetic',environment:'test',limit:2};
const row={application_id:'synthetic',environment:'test'};
test('supplemental readers parameterize scope, enforce limits and reject scope leaks',async()=>{
 for(const read of [readPostgresControlAudit,readPostgresPreservationHolds]){
  const db={async query(sql,params){assert.match(sql,/application_id=\$1 AND environment=\$2.*LIMIT \$3/);assert.deepEqual(params,['synthetic','test',2]);return {rows:[row]};}};
  assert.deepEqual(await read(db,scope),[row]);
  await assert.rejects(()=>read({query:async()=>({rows:[row,row]})},scope),/limit reached/);
  await assert.rejects(()=>read({query:async()=>({rows:[{...row,environment:'other'}]})},scope),/scope mismatch/);
  await assert.rejects(()=>read({query:async()=>{throw Error('missing table');}},scope),/missing table/);
 }
});
function barrierFixture({failLock=false,loseAfter=Infinity}={}){
 let checks=0;const calls=[];let release;
 const db={async query(sql,params){
  calls.push(sql);
  if(sql.startsWith('LOCK TABLE')&&failLock)throw Error('busy');
  if(sql.startsWith('SELECT count'))return {rows:[{locked:++checks<loseAfter?params[0].length:0}]};
  return {rows:[]};
 },release(discard){release=discard;}};
 return {run:createPostgresControlMaintenanceBarrier({pool:{connect:async()=>db}}),calls,released:()=>release};
}
test('maintenance fence uses all required table locks, verifies them and releases only after callback',async()=>{
 const f=barrierFixture();let token;
 assert.equal(await f.run(scope,async b=>{token=b;assert.equal(await b.assertHeld(),true);assert.equal(f.calls.includes('COMMIT'),false);return 'complete';}),'complete');
 assert.match(f.calls[1],/shared_backup_control_audit.*shared_backup_preservation_holds.*IN SHARE MODE NOWAIT/);
 assert.equal(f.calls.at(-1),'COMMIT');
 assert.equal(f.released(),false);
 assert.equal(await token.assertHeld(),false);
});
test('busy, lost fence and callback error abort and release connection',async()=>{
 for(const options of [{failLock:true},{loseAfter:2},{}]){
  const f=barrierFixture(options);
  await assert.rejects(()=>f.run(scope,async()=>{if(!options.loseAfter)throw Error('callback error');}),/busy|barrier lost|callback error/);
  assert.equal(f.calls.at(-1),'ROLLBACK');
  assert.equal(f.released(),false);
 }
});
