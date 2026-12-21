import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {encryptBytes,decryptBytes} from '@nikitiniu5-21/security-core';
import {hashPassword,verifyPassword,createSessionToken,sessionTokenDigest} from '@nikitiniu5-21/auth-core';
import {createNotificationService} from '@nikitiniu5-21/notification-core';
import {sealMedia,openMedia} from '@nikitiniu5-21/media-core';
import {createBackupStorageRouter} from '@nikitiniu5-21/backup-core';

test('synthetic application uses five public workspace APIs',async()=>{
 const applicationId='pilot',ownerId='synthetic-user',objectId='fixture';
 const password='synthetic-password-only';
 const hash=await hashPassword(password);
 assert.equal(await verifyPassword(password,hash),true);
 assert.equal(await verifyPassword('wrong',hash),false);
 const session=createSessionToken();
 assert.equal(sessionTokenDigest(session.token),session.digest);
 const messages=[];
 const notifications=createNotificationService({applicationName:'Pilot',transports:{email:async m=>{messages.push(m);return true;}}});
 assert.deepEqual(await notifications.send({channel:'email',to:'pilot@example.invalid',kind:'system',data:{title:'Pilot',body:'Synthetic notification'}}),{accepted:true});
 assert.equal(messages.length,1);
 const key=randomBytes(32),options={key,keyId:'synthetic-key',context:{applicationId,ownerId,objectId}};
 try{
  const bytes=Buffer.from('synthetic media fixture');
  const envelope=sealMedia(bytes,options);
  assert.deepEqual(openMedia(envelope,options),bytes);
  assert.throws(()=>decryptBytes(envelope,{...options,context:{...options.context,ownerId:'other'}}));
  const backupOptions={...options,context:{applicationId,ownerId,objectId:'backup-fixture'}};
  const encrypted=Buffer.from(JSON.stringify(encryptBytes(Buffer.from(JSON.stringify(envelope)),backupOptions)));
  const rows=new Map();
  const router=createBackupStorageRouter({targets:{local:{put:async r=>{if(rows.has(r.objectId))return 'exists';rows.set(r.objectId,Buffer.from(r.bytes));return 'stored';},get:async r=>rows.get(r.objectId)??null}},authorize:r=>r.applicationId===applicationId&&r.environment==='test'&&r.actor===ownerId});
  const scope={applicationId,environment:'test',backupId:'a'.repeat(64),actor:ownerId};
  const published=await router.publish({...scope,targets:['local'],bytes:encrypted});
  assert.equal(published.allVerified,true);
  const ref={...scope,target:'local',objectId:published.objectId,size:published.size};
  const restored=await router.fetch(ref);
  assert.deepEqual(openMedia(JSON.parse(decryptBytes(JSON.parse(restored),backupOptions).toString()),options),bytes);
  await assert.rejects(router.fetch({...ref,actor:'other'}),/denied/);
 }finally{key.fill(0);}
});
