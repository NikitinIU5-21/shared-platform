import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createBackupControlSnapshotCodec} from '../packages/backup-core/control-catalog-codec.js';

test('PHP and Node serialize the synthetic canonical control wire identically',()=>{
 const b='a'.repeat(64),m='b'.repeat(64),p='c'.repeat(64),s='d'.repeat(64);
 const input={schemaVersion:39,applicationId:'synthetic/quote"back\\slash',environment:'test',snapshotId:s,generation:1,previousDigest:null,createdAt:1,
 catalog:[{backupId:b,state:'recorded',manifestId:m,targets:['z','a'],createdAt:1,updatedAt:2}],
 deliveryJobs:[],passportJobs:[{backupId:b,manifestId:m,passportDigest:p,targets:['z','a'],verifiedTargets:['z'],state:'leased',attempts:1,nextAttemptAt:2}],
 schedule:null,retention:[],drills:[],holds:[],audit:[]};
 const expected=[1,39,input.applicationId,'test',s,1,null,1,[[b,'recorded',m,['a','z'],1,2]],[],[[b,m,p,['z','a'],['z'],'pending',1,1,2]],null,[],[],[],[]];
 let wire;
 const codec=createBackupControlSnapshotCodec({cipher:{encrypt(c){wire=Buffer.from(c.bytes);return Buffer.alloc(40,1);},decrypt(){throw Error('unused');}}});
 codec.seal(input);
 const php=execFileSync('php',['-r','echo json_encode(json_decode(stream_get_contents(STDIN), false, 512, JSON_THROW_ON_ERROR), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);'],{input:JSON.stringify(expected)});
 assert.deepEqual(php,wire);
});

import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
test('Node and PHP exchange authenticated control snapshots',()=>{
 const key=Buffer.alloc(32,97);
 const aad=c=>Buffer.from(JSON.stringify([c.applicationId,c.environment,c.snapshotId,c.generation,c.purpose]));
 const codec=createBackupControlSnapshotCodec({cipher:{
 encrypt(c){const iv=randomBytes(12),e=createCipheriv('aes-256-gcm',key,iv);e.setAAD(aad(c));const body=Buffer.concat([e.update(c.bytes),e.final()]);return Buffer.concat([iv,e.getAuthTag(),body]);},
 decrypt(c){const d=createDecipheriv('aes-256-gcm',key,c.bytes.subarray(0,12));d.setAAD(aad(c));d.setAuthTag(c.bytes.subarray(12,28));return Buffer.concat([d.update(c.bytes.subarray(28)),d.final()]);}
 }});
 const scope={applicationId:'synthetic/quote"back\\slash',environment:'test',snapshotId:'a'.repeat(64),generation:1};
 const snapshot={...scope,schemaVersion:39,previousDigest:null,createdAt:1,catalog:[],deliveryJobs:[],passportJobs:[],schedule:null,retention:[],drills:[],holds:[],audit:[]};
 const b='b'.repeat(64),m='c'.repeat(64),d='d'.repeat(64);
 snapshot.catalog=[{backupId:b,state:'recorded',manifestId:m,targets:['z','a'],createdAt:1,updatedAt:2}];
 snapshot.deliveryJobs=[{backupId:b,manifestId:m,state:'leased',attempts:1,nextAttemptAt:3}];
 snapshot.passportJobs=[{backupId:b,manifestId:m,passportDigest:d,targets:['z','a'],verifiedTargets:['z'],state:'pending',attempts:1,nextAttemptAt:3}];
 snapshot.schedule={revision:1,profileId:d,enabled:true,intervalSeconds:300,nextRunAt:4};
 snapshot.retention=[{backupId:b,manifestId:m,targets:['z','a'],startedAt:1,finishedAt:null}];
 snapshot.drills=[{backupId:b,drillId:d,manifestId:m,policyId:d,requiredChecks:['z','a'],state:'passed',startedAt:1,finishedAt:2}];
 snapshot.holds=[{backupId:b,holdId:d,reasonCode:'synthetic',createdAt:1,active:true}];
 snapshot.audit=[{eventId:d,eventType:'synthetic',occurredAt:1,actorRef:null}];
 const sealed=codec.seal(snapshot);
 const php=JSON.parse(execFileSync('php',['-r',String.raw`
 foreach(['SnapshotHeader','Catalog','DeliveryJobs','PassportJobs','Schedule','Retention','Drills','Holds','Audit','SnapshotWire','SnapshotCodec','AesGcm'] as $name)require 'php/backup-core/src/BackupControl'.$name.'.php';
 $c=new SharedPlatform\Backup\BackupControlAesGcm(str_repeat('a',32));
 $codec=new SharedPlatform\Backup\BackupControlSnapshotCodec($c->encrypt(...),$c->decrypt(...));
 $i=json_decode(stream_get_contents(STDIN),true,32,JSON_THROW_ON_ERROR);
 $i['bytes']=base64_decode($i['bytes'],true);
 $opened=$codec->open($i);
 unset($opened['ciphertextDigest'],$opened['ciphertextSize'],$opened['restoreVerified'],$opened['eligibility']);
 $s=$codec->seal($opened);
 echo json_encode(['snapshot'=>$opened,'bytes'=>base64_encode($s['bytes']),'digest'=>$s['digest']],JSON_THROW_ON_ERROR);
 `],{input:JSON.stringify({...scope,bytes:sealed.bytes.toString('base64'),digest:sealed.digest})}));
 assert.deepEqual(php.snapshot,sealed.snapshot);
 const opened=codec.open({...scope,bytes:Buffer.from(php.bytes,'base64'),digest:php.digest});
 assert.equal(opened.restoreVerified,false);
 assert.equal(opened.eligibility,'unknown');
 for(const k of Object.keys(sealed.snapshot))assert.deepEqual(opened[k],sealed.snapshot[k]);
});
