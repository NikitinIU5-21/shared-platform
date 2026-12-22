import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import mysql from 'mysql2/promise';
import {createContactService} from '../packages/crm-core/index.js';
import {createMysqlContactStore} from '../packages/crm-core/mysql-store.js';
import {createContactPointCodec} from '../packages/crm-core/contact-point-codec.js';
import {createContactPointService} from '../packages/crm-core/contact-point-service.js';
import {createMysqlContactPointStore} from '../packages/crm-core/mysql-contact-point-store.js';
test('MySQL encrypted contact point lifecycle',async()=>{
 if(!process.env.TEST_MYSQL_URL)throw Error('TEST_MYSQL_URL required');
 const pool=mysql.createPool(process.env.TEST_MYSQL_URL);
 const applicationId='crm-points-'+randomUUID(),ctx={workspaceId:'studio',actorId:'staff'};
 const authorize=s=>s.actorId==='staff',key=randomBytes(32);
 try{
 for(const file of ['mysql.sql','mysql-audit.sql','mysql-contact-points.sql','mysql-contact-point-audit.sql'])await pool.query(await readFile(new URL('../packages/crm-core/schema/'+file,import.meta.url),'utf8'));
 const crm=createContactService({applicationId,store:createMysqlContactStore(pool),authorize});
 const codec=createContactPointCodec({applicationId,keyProvider:{getKey:()=>key},authorize});
 const points=createContactPointService({applicationId,store:createMysqlContactPointStore(pool),codec,authorize,activeKeyId:()=> 'fixture-key'});
 const c=await crm.create(ctx,{displayName:'Synthetic'});
 const value='fixture@example.invalid';
 const p=await points.create(ctx,c.id,'email',value);
 assert.equal((await points.get(ctx,c.id,p.pointId,'email')).value,value);
 const raw=(await pool.query('SELECT envelope FROM crm_contact_points WHERE application_id=?',[applicationId]))[0][0];
 assert.ok(!JSON.stringify(raw).includes(value));
 assert.equal(await points.get({...ctx,workspaceId:'other'},c.id,p.pointId,'email'),null);
 await assert.rejects(points.get({...ctx,actorId:'guest'},c.id,p.pointId,'email'));
 const next=await points.update(ctx,c.id,p.pointId,'email',1,'new@example.invalid');
 assert.equal(next.revision,2);
 await assert.rejects(points.update(ctx,c.id,p.pointId,'email',1,value));
 await pool.query("INSERT INTO crm_contact_point_audit(application_id,workspace_id,point_id,actor_id,action,revision,occurred_at) VALUES(?,?,?,?,'contactPoint.update',3,UTC_TIMESTAMP(3))",[applicationId,ctx.workspaceId,p.pointId,ctx.actorId]);
 await assert.rejects(points.update(ctx,c.id,p.pointId,'email',2,value),{code:'ER_DUP_ENTRY'});
 assert.equal((await points.get(ctx,c.id,p.pointId,'email')).value,'new@example.invalid');
 await crm.archive(ctx,c.id,1);
 assert.equal(await points.get(ctx,c.id,p.pointId,'email'),null);
 await assert.rejects(points.update(ctx,c.id,p.pointId,'email',2,value));
 }finally{try{for(const table of ['crm_contact_point_audit','crm_contact_points','crm_contact_audit','crm_contacts'])await pool.query('DELETE FROM '+table+' WHERE application_id=?',[applicationId]);}finally{await pool.end();}}
});
