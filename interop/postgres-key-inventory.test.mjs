import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import {randomUUID} from 'node:crypto';
import {createPostgresKeyInventory} from '../packages/security-core/postgres-key-inventory.js';
test('SQL envelope metadata inventory is app-scoped, exact and conservative',async()=>{
  if(!process.env.TEST_PG_URL)throw Error('TEST_PG_URL required');
  const pool=new pg.Pool({connectionString:process.env.TEST_PG_URL});
  const app=randomUUID(),other=randomUUID();
  try{
    for(const [a,s,k] of [[app,'a','old'],[app,'b','OLD'],[app,'c',null],[app,'d',9],[app,'e','bad key'],[other,'a','old']]){
      await pool.query("INSERT INTO shared_auth_accounts(application_id,subject_id,created_at,updated_at) VALUES($1,$2,0,0)",[a,s]);
      await pool.query("INSERT INTO shared_auth_profiles(application_id,subject_id,schema_version,profile_envelope,updated_at) VALUES($1,$2,1,$3,0)",[a,s,k===null?{}:{keyId:k}]);
    }
    const inspect=createPostgresKeyInventory({pool,authorize:s=>s.applicationId===app});
    await assert.rejects(inspect({applicationId:other,keyId:'old'}),/denied/);
    const result=await inspect({applicationId:app,keyId:'old'});
    assert.deepEqual(result,{coverage:'partial',authenticated:false,counts:[{source:'profiles',total:'5',matches:'1',unknown:'3'},{source:'contacts',total:'0',matches:'0',unknown:'0'},{source:'notificationJobs',total:'0',matches:'0',unknown:'0'}]});
  }finally{try{await pool.query('DELETE FROM shared_auth_accounts WHERE application_id IN ($1,$2)',[app,other]);}finally{await pool.end();}}
});
