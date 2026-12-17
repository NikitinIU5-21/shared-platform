import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import {createPostgresPagedSqlInventory} from '../packages/security-core/postgres-paged-sql-inventory.js';
import {randomUUID} from 'node:crypto';
import {encryptBytes} from '../packages/security-core/index.js';
import {createKeyProvider} from '../packages/security-core/key-provider.js';
import {createPostgresAuthenticatedProfileInventory} from '../packages/security-core/postgres-authenticated-profile-inventory.js';
test('auth inventory checks original AAD and every key, not only candidate matches',async()=>{
  if(!process.env.TEST_PG_URL)throw Error('TEST_PG_URL required');
  const pool=new pg.Pool({connectionString:process.env.TEST_PG_URL});
  const app=randomUUID(),other=randomUUID(),contact=randomUUID();
  const keys={old:Buffer.alloc(32,1),new:Buffer.alloc(32,2)};
  const seal=(applicationId,ownerId,objectId,keyId)=>encryptBytes(Buffer.from('{}'),{key:keys[keyId],keyId,context:{applicationId,ownerId,objectId}});
  let maintain=true;
  const inspect=createPostgresAuthenticatedProfileInventory({pool,keyProvider:createKeyProvider({activeKeyId:'new',resolveKey:id=>keys[id]}),authorize:s=>s.applicationId===app,canMaintain:()=>maintain});
  try{
    for(const [a,s,k,owner] of [[app,'a','old','a'],[app,'b','new','b'],[app,'c','new','wrong'],[other,'a','old','a']]){
      await pool.query("INSERT INTO shared_auth_accounts(application_id,subject_id,status,created_at,updated_at) VALUES($1,$2,'disabled',0,0)",[a,s]);
      await pool.query('INSERT INTO shared_auth_profiles(application_id,subject_id,schema_version,profile_envelope,updated_at) VALUES($1,$2,1,$3,0)',[a,s,seal(a,owner,'profile',k)]);
    }
    await pool.query("INSERT INTO shared_auth_contacts(application_id,contact_id,subject_id,channel,lookup_digest,contact_envelope,created_at,updated_at) VALUES($1,$2,'a','email',$3,$4,0,0)",[app,contact,'a'.repeat(64),seal(app,'a',contact,'old')]);
    const page=createPostgresPagedSqlInventory({pool,keyProvider:createKeyProvider({activeKeyId:'new',resolveKey:id=>keys[id]}),authorize:s=>s.applicationId===app,canMaintain:()=>maintain});
    let after=null,total=0,unknown=0;
    for(let i=0;i<4;i++){const p=await page({applicationId:app,keyId:'old',source:'profiles',after,limit:1});total+=p.counts.total;unknown+=p.counts.unknown;after=p.nextAfter;if(p.done)break;}
    assert.equal(total,3);assert.equal(unknown,1);assert.equal(after,null);
    assert.equal((await page({applicationId:app,keyId:'old',source:'contacts'})).counts.matches,1);
    assert.deepEqual(await inspect({applicationId:app,keyId:'old'}),{coverage:'partial',complete:false,counts:[{source:'profiles',total:3,verified:2,matches:1,unknown:1},{source:'contacts',total:1,verified:1,matches:1,unknown:0}],retirementAuthorized:false});
    assert.deepEqual(await inspect({applicationId:app,keyId:'old',limit:2}),{coverage:'partial',complete:false,reason:'limit_exceeded',retirementAuthorized:false});
    await pool.query("DELETE FROM shared_auth_profiles WHERE application_id=$1 AND subject_id='c'",[app]);
    const good=await inspect({applicationId:app,keyId:'absent'});assert.equal(good.complete,true);assert.equal(good.retirementAuthorized,false);assert.equal(good.counts[0].matches,0);
    await assert.rejects(inspect({applicationId:other,keyId:'old'}),/denied/);
    maintain=false;await assert.rejects(inspect({applicationId:app,keyId:'old'}),/denied/);
  }finally{try{await pool.query('DELETE FROM shared_auth_accounts WHERE application_id IN ($1,$2)',[app,other]);}finally{await pool.end();}}
});
