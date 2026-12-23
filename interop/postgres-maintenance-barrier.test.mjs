import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {createPostgresMaintenanceBarrier} from '../packages/maintenance-barrier/postgres.js';
test('PostgreSQL maintenance locks exclude conflicting transactions',async()=>{
 if(!process.env.TEST_PG_URL)throw Error('TEST_PG_URL required');
 const pool=new pg.Pool({connectionString:process.env.TEST_PG_URL,max:4});
 const barrier=createPostgresMaintenanceBarrier({pool,authorize:()=>true});
 const scope={applicationId:'fixture-'+randomUUID(),workspaceId:'studio'};
 try{
  await barrier.withSharedTransaction(scope,async()=>{
   await barrier.withSharedTransaction(scope,async()=>{});
   await assert.rejects(barrier.withExclusiveTransaction(scope,async()=>assert.fail('exclusive executed')),/busy/);
  });
  await barrier.withExclusiveTransaction(scope,async()=>{
   await assert.rejects(barrier.withSharedTransaction(scope,async()=>assert.fail('writer executed')),/busy/);
   await assert.rejects(barrier.withExclusiveTransaction(scope,async()=>assert.fail('exclusive executed')),/busy/);
   await barrier.withSharedTransaction({...scope,workspaceId:'other'},async()=>{});
  });
  await assert.rejects(barrier.withSharedTransaction(scope,async db=>{
   await db.query('CREATE TEMP TABLE maintenance_fixture(id integer)');
   throw Error('fixture rollback');
  }),/fixture rollback/);
  await barrier.withExclusiveTransaction(scope,async db=>{
   assert.equal((await db.query('SELECT 1 AS ok')).rows[0].ok,1);
  });
 }finally{await pool.end();}
});
