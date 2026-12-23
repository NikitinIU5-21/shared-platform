import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import mysql from 'mysql2/promise';
import {createMysqlMaintenanceBarrier} from '../packages/maintenance-barrier/mysql.js';
test('MySQL maintenance row locks exclude conflicting transactions',async()=>{
 if(!process.env.TEST_MYSQL_URL)throw Error('TEST_MYSQL_URL required');
 const pool=mysql.createPool(process.env.TEST_MYSQL_URL);
 const barrier=createMysqlMaintenanceBarrier({pool,authorize:()=>true});
 const scope={applicationId:'fixture-'+randomUUID(),workspaceId:'studio'};
 try{
  await pool.query(await readFile(new URL('../packages/maintenance-barrier/schema/mysql.sql',import.meta.url),'utf8'));
  await pool.query('INSERT INTO shared_maintenance_scope(application_id,workspace_id) VALUES (?,?),(?,?)',[scope.applicationId,'studio',scope.applicationId,'other']);
  await barrier.withSharedTransaction(scope,async()=>{
   await barrier.withSharedTransaction(scope,async()=>{});
   await assert.rejects(barrier.withExclusiveTransaction(scope,async()=>assert.fail('exclusive executed')),{code:'ER_LOCK_NOWAIT'});
  });
  await barrier.withExclusiveTransaction(scope,async()=>{
   await assert.rejects(barrier.withSharedTransaction(scope,async()=>assert.fail('writer executed')),{code:'ER_LOCK_NOWAIT'});
   await barrier.withSharedTransaction({...scope,workspaceId:'other'},async()=>{});
  });
  await assert.rejects(barrier.withSharedTransaction({...scope,workspaceId:'missing'},async()=>assert.fail('unregistered write')),/not provisioned/);
  await assert.rejects(barrier.withSharedTransaction(scope,async()=>{throw Error('fixture rollback');}),/fixture rollback/);
  await barrier.withExclusiveTransaction(scope,async()=>{});
 }finally{try{await pool.query('DELETE FROM shared_maintenance_scope WHERE application_id=?',[scope.applicationId]);}finally{await pool.end();}}
});
