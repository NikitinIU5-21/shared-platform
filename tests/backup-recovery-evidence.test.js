import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createPostgresBackupRecoveryEvidence} from '../packages/backup-core/postgres-recovery-evidence.js';

const app='synthetic-app',environment='test',backupId='a'.repeat(64),manifestId='b'.repeat(64),policyId='c'.repeat(64),drillId='d'.repeat(64);
const at=new Date('2026-12-19T00:00:00.000Z');
const checks=['application-smoke','isolated-import','stream-integrity'];
function makeEvidence({row={},allowed=true}={}){
 const calls=[];
 const proof={drill_id:drillId,manifest_id:manifestId,state:'passed',required_checks:JSON.stringify(checks),
   results:JSON.stringify(checks.map(checkId=>({checkId,passed:true}))),started_at:at,finished_at:new Date(at.getTime()+1000),fresh:true,...row};
 const client={async query(sql,args){calls.push({sql,args});return {rows:[proof],rowCount:1};},release(){}};\n const pool={async query(sql,args){calls.push({sql,args});return {rows:[proof],rowCount:1};},async connect(){return client;}};
 const evidence=createPostgresBackupRecoveryEvidence({pool,manifestCodec:{open(){}},authorize:async()=>allowed,
   applicationId:app,environment,policyId,requiredChecks:checks,maxAgeSeconds:3600});
 return {evidence,calls,proof};
}
test('fresh proof is bound to the exact manifest and required policy checks',async()=>{
 const f=makeEvidence();
 const result=await f.evidence.read({applicationId:app,environment,backupId});
 assert.equal(result.restoreVerified,true);
 assert.equal(await f.evidence.isVerified({applicationId:app,environment,backupId,manifestId}),true);
 assert.equal(await f.evidence.isVerified({applicationId:app,environment,backupId,manifestId:'e'.repeat(64)}),false);
 assert.deepEqual(result.results.map(x=>x.checkId),checks);
 assert.ok(f.calls.every(x=>x.args[0]===app&&x.args[1]===environment&&x.args[2]===backupId));
});
test('freshness query rejects future start times and inverted or future completion times',async()=>{
 const f=makeEvidence();
 await f.evidence.read({applicationId:app,environment,backupId});
 const sql=f.calls[0].sql;
 assert.match(sql,/d\.started_at<=statement_timestamp\(\)/);
 assert.match(sql,/d\.finished_at>=d\.started_at/);
 assert.match(sql,/d\.finished_at<=statement_timestamp\(\)/);
 assert.match(sql,/d\.started_at >= statement_timestamp\(/);
});
test('changed required-check policy never reuses historical evidence',async()=>{
 const f=makeEvidence({row:{required_checks:JSON.stringify(['application-smoke','isolated-import','stream-integrity','extra'])}});
 const result=await f.evidence.read({applicationId:app,environment,backupId});
 assert.equal(result.status,'policy-mismatch');
 assert.equal(result.restoreVerified,false);
});
test('failed and running attempts cannot be accepted as restore proof',async()=>{
 const failed=makeEvidence({row:{state:'failed',results:JSON.stringify(checks.map(checkId=>({checkId,passed:false}))),fresh:true}});
 assert.equal((await failed.evidence.read({applicationId:app,environment,backupId})).restoreVerified,false);
 const running=makeEvidence({row:{state:'running',results:null,finished_at:null,fresh:false}});
 assert.equal((await running.evidence.read({applicationId:app,environment,backupId})).restoreVerified,false);
});
test('authorization failure blocks evidence reads',async()=>{
 const f=makeEvidence({allowed:false});
 await assert.rejects(f.evidence.read({applicationId:app,environment,backupId}),/denied/);
});
test('migration permits only a single immutable running-to-terminal transition',async()=>{
 const sql=await readFile(new URL('../database/postgresql/041_backup_recovery_drills_immutability.sql',import.meta.url),'utf8');
 assert.match(sql,/OLD\.state IS DISTINCT FROM 'running'/);
 assert.match(sql,/NEW\.state NOT IN \('passed','failed'\)/);
 for(const field of ['application_id','environment','backup_id','drill_id','manifest_id','policy_id','required_checks','started_at'])
   assert.match(sql,new RegExp('NEW\\.'+field+' IS DISTINCT FROM OLD\\.'+field));
 assert.match(sql,/BEFORE INSERT OR UPDATE OR DELETE/);
 assert.match(sql,/BEFORE TRUNCATE/);
 assert.match(sql,/REVOKE DELETE, TRUNCATE/);
});
