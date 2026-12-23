import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {createContactService} from '../packages/crm-core/index.js';
import {createPostgresContactStore} from '../packages/crm-core/postgres-store.js';
test('CRM PostgreSQL lifecycle and atomic audit',async()=>{
 if(!process.env.TEST_PG_URL)throw Error('TEST_PG_URL required');
 const pool=new pg.Pool({connectionString:process.env.TEST_PG_URL});
 const applicationId='crm-test-'+randomUUID();
 const ctx={workspaceId:'studio-a',actorId:'staff'};
 try{
  for(const file of ['postgresql.sql','postgresql-audit.sql'])await pool.query(await readFile(new URL('../packages/crm-core/schema/'+file,import.meta.url),'utf8'));
  const store=createPostgresContactStore(pool);
  const crm=createContactService({applicationId,store,authorize:s=>s.actorId==='staff'});
  const c=await crm.create(ctx,{displayName:'Synthetic student'});
  assert.equal(await crm.get({...ctx,workspaceId:'studio-b'},c.id),null);
  assert.equal(await createContactService({applicationId:'foreign-'+applicationId,store,authorize:()=>true}).get(ctx,c.id),null);
  const results=await Promise.allSettled(['First','Second'].map(displayName=>crm.update(ctx,c.id,1,{displayName})));
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(results.filter(r=>r.status==='rejected').length,1);
  // Force a unique audit collision for the next revision.
  await pool.query("INSERT INTO crm_contact_audit(application_id,workspace_id,contact_id,actor_id,action,revision) VALUES($1,$2,$3,$4,'contact.update',3)",[applicationId,ctx.workspaceId,c.id,ctx.actorId]);
  await assert.rejects(crm.update(ctx,c.id,2,{displayName:'Rollback fixture'}),{code:'23505'});
  assert.equal((await crm.get(ctx,c.id)).revision,2);
  assert.notEqual((await crm.get(ctx,c.id)).displayName,'Rollback fixture');
  await pool.query('DELETE FROM crm_contact_audit WHERE application_id=$1 AND revision=3',[applicationId]);
  assert.equal((await crm.archive(ctx,c.id,2)).status,'archived');
  assert.equal((await pool.query('SELECT revision FROM crm_contact_audit WHERE application_id=$1 ORDER BY revision',[applicationId])).rows.map(r=>Number(r.revision)).join(','),'1,2,3');
 }finally{
  try{await pool.query('DELETE FROM crm_contact_audit WHERE application_id=$1',[applicationId]);await pool.query('DELETE FROM crm_contacts WHERE application_id=$1',[applicationId]);}finally{await pool.end();}
 }
});

import {randomBytes} from 'node:crypto';
import {createContactPointCodec} from '../packages/crm-core/contact-point-codec.js';
import {createDisplayNameCodec} from '../packages/crm-core/display-name-codec.js';
test('CRM PostgreSQL stores protected names without plaintext',async()=>{
 if(!process.env.TEST_PG_URL)throw Error('TEST_PG_URL required');
 const pool=new pg.Pool({connectionString:process.env.TEST_PG_URL});
 const applicationId='crm-protected-'+randomUUID(),ctx={workspaceId:'studio',actorId:'staff'},key=randomBytes(32);
 try{
  for(const file of ['postgresql.sql','postgresql-audit.sql'])await pool.query(await readFile(new URL('../packages/crm-core/schema/'+file,import.meta.url),'utf8'));
  const displayNameCodec=createDisplayNameCodec({codec:createContactPointCodec({applicationId,keyProvider:{getKey:()=>key},authorize:()=>true}),resolveKeyId:()=> 'fixture-key'});
  const store=createPostgresContactStore(pool);
  const legacy=createContactService({applicationId,store,authorize:()=>true});
  const old=await legacy.create(ctx,{displayName:'Legacy synthetic'});
  await legacy.archive(ctx,old.id,1);
  const migration=await migrateDisplayNames({scope:{...ctx,applicationId},store,codec:displayNameCodec,assertMaintenance:()=>true});
  assert.equal(migration.migrated,1);
  assert.equal((await migrateDisplayNames({scope:{...ctx,applicationId},store,codec:displayNameCodec,assertMaintenance:()=>true})).verified,1);
  const crm=createContactService({applicationId,store,authorize:()=>true,displayNameCodec});
  const migrated=await crm.get(ctx,old.id);
  assert.equal(migrated.displayName,'Legacy synthetic');
  assert.equal(migrated.status,'archived');
  assert.equal(migrated.revision,3);
  const name='Synthetic protected student 🎵';
  const c=await crm.create(ctx,{displayName:name});
  const raw=(await pool.query('SELECT display_name FROM crm_contacts WHERE application_id=$1 AND contact_id=$2',[applicationId,c.id])).rows[0].display_name;
  assert.ok(raw.startsWith('crm-name:v1:'));assert.ok(!raw.includes(name));
  assert.equal((await crm.get(ctx,c.id)).displayName,name);
  assert.equal((await crm.update(ctx,c.id,1,{displayName:'Updated synthetic'})).displayName,'Updated synthetic');
  assert.equal((await crm.archive(ctx,c.id,2)).status,'archived');
 }finally{
  try{await pool.query('DELETE FROM crm_contact_audit WHERE application_id=$1',[applicationId]);await pool.query('DELETE FROM crm_contacts WHERE application_id=$1',[applicationId]);}finally{await pool.end();}
 }
});

import {migrateDisplayNames} from '../packages/crm-core/migrate-display-names.js';

import {createPostgresMaintenanceBarrier} from '../packages/maintenance-barrier/postgres.js';
test('CRM PostgreSQL writes and audit respect transaction maintenance fence',async()=>{
 if(!process.env.TEST_PG_URL)throw Error('TEST_PG_URL required');
 const pool=new pg.Pool({connectionString:process.env.TEST_PG_URL});
 const applicationId='crm-fence-'+randomUUID(),ctx={workspaceId:'studio',actorId:'staff'},scope={...ctx,applicationId};
 try{
  for(const file of ['postgresql.sql','postgresql-audit.sql'])await pool.query(await readFile(new URL('../packages/crm-core/schema/'+file,import.meta.url),'utf8'));
  const barrier=createPostgresMaintenanceBarrier({pool,authorize:()=>true});
  const crm=createContactService({applicationId,store:createPostgresContactStore(pool,{maintenanceBarrier:barrier}),authorize:()=>true});
  const c=await crm.create(ctx,{displayName:'Synthetic'});
  await barrier.withExclusiveTransaction(scope,async()=>{
   await assert.rejects(crm.update(ctx,c.id,1,{displayName:'Blocked'}),/Maintenance busy/);
   await assert.rejects(crm.archive(ctx,c.id,1),/Maintenance busy/);
   await assert.rejects(crm.create(ctx,{displayName:'Blocked'}),/Maintenance busy/);
  });
  assert.equal((await crm.get(ctx,c.id)).revision,1);
  assert.equal(Number((await pool.query('SELECT count(*) AS n FROM crm_contact_audit WHERE application_id=$1',[applicationId])).rows[0].n),1);
  assert.equal((await crm.update(ctx,c.id,1,{displayName:'Resumed'})).revision,2);
 }finally{try{await pool.query('DELETE FROM crm_contact_audit WHERE application_id=$1',[applicationId]);await pool.query('DELETE FROM crm_contacts WHERE application_id=$1',[applicationId]);}finally{await pool.end();}}
});
