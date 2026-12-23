import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {createContactService} from '../packages/crm-core/index.js';
import {createPostgresContactStore} from '../packages/crm-core/postgres-store.js';
test('Node and PHP share CRM contacts and revisions',async()=>{
 if(!process.env.TEST_PG_URL)throw Error('TEST_PG_URL required');
 const url=new URL(process.env.TEST_PG_URL);
 const pool=new pg.Pool({connectionString:url.href});
 const applicationId='crm-wire-'+randomUUID(),ctx={workspaceId:'studio',actorId:'staff'};
 const php=async(id,revision)=>{
 const code=String.raw`foreach(['ContactStore','ContactService','PdoContactStore'] as $c)require 'php/crm-core/src/'.$c.'.php';
 $db=new PDO(getenv('CRM_DSN'),getenv('CRM_USER'),getenv('CRM_PASSWORD'),[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION]);
 $crm=new SharedPlatform\Crm\ContactService($argv[1],new SharedPlatform\Crm\PdoContactStore($db),fn($s)=>$s['actorId']==='staff');
 $ctx=['workspaceId'=>'studio','actorId'=>'staff'];
 $before=$crm->get($ctx,$argv[2]);
 $after=$crm->update($ctx,$argv[2],(int)$argv[3],['displayName'=>'PHP fixture']);
 echo json_encode(['before'=>$before,'after'=>$after],JSON_THROW_ON_ERROR);`;
 const {stdout}=await promisify(execFile)('php',['-r',code,applicationId,id,String(revision)],{timeout:10000,env:{...process.env,CRM_DSN:'pgsql:host='+url.hostname+';port='+(url.port||5432)+';dbname='+url.pathname.slice(1),CRM_USER:decodeURIComponent(url.username),CRM_PASSWORD:decodeURIComponent(url.password)}});
 return JSON.parse(stdout);
 };
 try{
 for(const file of ['postgresql.sql','postgresql-audit.sql'])await pool.query(await readFile(new URL('../packages/crm-core/schema/'+file,import.meta.url),'utf8'));
 const crm=createContactService({applicationId,store:createPostgresContactStore(pool),authorize:()=>true});
 const created=await crm.create(ctx,{displayName:'Node fixture'});
 const result=await php(created.id,1);
 assert.deepEqual(result.before,created);
 assert.deepEqual(await crm.get(ctx,created.id),result.after);
 assert.equal(result.after.revision,2);
 await assert.rejects(crm.update(ctx,created.id,1,{displayName:'Stale'}),/conflict/);
 assert.equal((await crm.archive(ctx,created.id,2)).status,'archived');
 }finally{try{await pool.query('DELETE FROM crm_contact_audit WHERE application_id=$1',[applicationId]);await pool.query('DELETE FROM crm_contacts WHERE application_id=$1',[applicationId]);}finally{await pool.end();}}
});
