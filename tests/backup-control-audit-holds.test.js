import test from 'node:test';
import assert from 'node:assert/strict';
import {appendPostgresControlAudit,createPostgresPreservationHoldStore,withPostgresPreservationGuard} from '../packages/backup-core/postgres-control-adapters.js';
const app='synthetic',env='test',backup='a'.repeat(64),hold='b'.repeat(64);
function fakePool({held=false,retentionStarted=false}={}){
 const calls=[];let active=held,started=retentionStarted,locked=false;
 const db={async query(sql,p=[]){calls.push({sql,p});
  if(sql==='BEGIN'||sql==='COMMIT'||sql==='ROLLBACK')return {rows:[],rowCount:0};
  if(sql.includes('SELECT state FROM shared_backup_catalog'))return {rows:[{state:'recorded'}],rowCount:1};
  if(sql.includes('SELECT backup_id FROM shared_backup_catalog'))return {rows:[{backup_id:backup}],rowCount:1};
  if(sql.includes('SELECT 1 FROM shared_backup_retention'))return {rows:started?[{}]:[],rowCount:started?1:0};
  if(sql.includes('SELECT hold_id FROM shared_backup_preservation_holds'))return {rows:active?[{hold_id:hold}]:[],rowCount:active?1:0};
  if(sql.includes('SELECT backup_id,active FROM shared_backup_preservation_holds'))return {rows:[{backup_id:backup,active}],rowCount:1};
  if(sql.includes('INSERT INTO shared_backup_control_audit'))return {rows:[],rowCount:1};
  if(sql.includes('INSERT INTO shared_backup_preservation_holds')){active=true;return {rows:[{hold_id:hold}],rowCount:1};}
  if(sql.includes('UPDATE shared_backup_preservation_holds')){active=false;return {rows:[],rowCount:1};}
  return {rows:[],rowCount:0};
 },release(){}};
 return {pool:{connect:async()=>db},db,calls,isActive:()=>active};
}
test('audit writer appends only bounded metadata using caller transaction',async()=>{
 const f=fakePool();
 await appendPostgresControlAudit(f.db,{applicationId:app,environment:env,eventId:'c'.repeat(64),eventType:'hold-created',subjectId:hold,actorRef:null});
 const q=f.calls[0];assert.match(q.sql,/INSERT INTO shared_backup_control_audit/);assert.deepEqual(q.p,[app,env,'c'.repeat(64),'hold-created',hold,null]);
 await assert.rejects(()=>appendPostgresControlAudit(f.db,{applicationId:app,environment:env,eventId:'bad',eventType:'x'}),/Invalid backup control audit/);
});
test('hold create and release are authorized, transactional and append audit before state transition',async()=>{
 const f=fakePool();let id=0;
 const store=createPostgresPreservationHoldStore({pool:f.pool,authorize:async()=>true,createId:()=>String(++id).repeat(64)});
 const created=await store.create({applicationId:app,environment:env,backupId:backup,reasonCode:'legal-hold',actor:'operator',actorRef:'d'.repeat(64)});
 assert.equal(created.active,true);assert.equal(f.isActive(),true);
 const auditIndex=f.calls.findIndex(x=>x.sql.includes('INSERT INTO shared_backup_control_audit'));
 const holdIndex=f.calls.findIndex(x=>x.sql.includes('INSERT INTO shared_backup_preservation_holds'));
 assert.ok(auditIndex>=0&&holdIndex>auditIndex);
 const released=await store.release({applicationId:app,environment:env,holdId:created.holdId,actor:'operator',actorRef:'d'.repeat(64)});
 assert.equal(released.released,true);assert.equal(f.isActive(),false);
 const releaseAudit=f.calls.findIndex(x=>x.sql.includes('INSERT INTO shared_backup_control_audit')&&x.p[3]==='hold-released');
 const update=f.calls.findIndex(x=>x.sql.includes('UPDATE shared_backup_preservation_holds'));
 assert.ok(releaseAudit>=0&&update>releaseAudit);
});
test('hold creation is rejected once retention has started',async()=>{
 const f=fakePool({retentionStarted:true});
 const store=createPostgresPreservationHoldStore({pool:f.pool,authorize:async()=>true,createId:()=> 'e'.repeat(64)});
 await assert.rejects(()=>store.create({applicationId:app,environment:env,backupId:backup,reasonCode:'legal-hold',actor:'operator'}),/Retention already started/);
 assert.equal(f.calls.some(x=>x.sql.includes('INSERT INTO shared_backup_preservation_holds')),false);
});
test('retention guard pauses on active holds and commits intent before physical deletion',async()=>{
 const held=fakePool({held:true});
 assert.deepEqual(await withPostgresPreservationGuard(held.db,{applicationId:app,environment:env,backupId:backup},async()=>({}),async()=>({status:'deleted'})),{status:'held',backupId:backup});
 assert.equal(held.calls.at(-1).sql,'ROLLBACK');
 const clear=fakePool();const order=[];
 const result=await withPostgresPreservationGuard(clear.db,{applicationId:app,environment:env,backupId:backup},async()=>{order.push('prepare');return {intent:true};},async prepared=>{assert.equal(prepared.intent,true);order.push('delete');return {status:'expired'};});
 assert.deepEqual(result,{status:'expired'});assert.deepEqual(order,['prepare','delete']);
 assert.ok(clear.calls.findIndex(x=>x.sql==='COMMIT')<clear.calls.length);
});
