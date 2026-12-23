import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {createContactPointCodec} from '../packages/crm-core/contact-point-codec.js';
test('CRM encrypted Unicode contact points interoperate',async()=>{
 const key=randomBytes(32);
 const r={workspaceId:'studio',contactId:'contact',pointId:'point',actorId:'staff',kind:'displayName'};
 const codec=createContactPointCodec({applicationId:'fixture-app',keyProvider:{getKey:()=>key},authorize:()=>true});
 const value='Тестовый клиент / Ёж 🎵';
 const envelope=await codec.seal(r,value,'fixture-key');
 const code="require 'php/security-core/src/Envelope.php'; require 'php/crm-core/src/ContactPointCodec.php'; $x=json_decode(stream_get_contents(STDIN),true,16,JSON_THROW_ON_ERROR); $c=new \\SharedPlatform\\Crm\\ContactPointCodec('fixture-app',fn($id)=>base64_decode($x['key'],true),fn($s)=>true); echo json_encode(['value'=>$c->open($x['scope'],$x['envelope']),'envelope'=>$c->seal($x['scope'],$x['value'],'fixture-key')],JSON_THROW_ON_ERROR);";
 const mismatchCode=code;
 const deniedCode=mismatchCode.slice(0,mismatchCode.indexOf('echo json_encode'))+"$s=$x['scope']; $s['applicationId']='foreign-app'; foreach(['seal','open'] as $op){try{if($op==='seal')$c->seal($s,$x['value'],'fixture-key');else $c->open($s,$x['envelope']);exit(2);}catch(RuntimeException $e){if($e->getMessage()!=='CRM application mismatch')exit(3);}} echo 'denied';";
 const denied=spawnSync('php',['-r',deniedCode],{input:JSON.stringify({key:key.toString('base64'),scope:r,envelope,value}),encoding:'utf8',timeout:10000});
 assert.equal(denied.status,0,denied.stderr);
 assert.equal(denied.stdout,'denied');
 const run=spawnSync('php',['-r',code],{input:JSON.stringify({key:key.toString('base64'),scope:r,envelope,value}),encoding:'utf8',timeout:10000});
 assert.equal(run.status,0,run.stderr);
 const result=JSON.parse(run.stdout);
 assert.equal(result.value,value);
 assert.equal(await codec.open(r,result.envelope),value);
 await assert.rejects(codec.open({...r,contactId:'other'},result.envelope));
});

import {createDisplayNameCodec} from '../packages/crm-core/display-name-codec.js';
test('versioned CRM display names interoperate in both directions',async()=>{
 const key=randomBytes(32);
 const scope={applicationId:'fixture-app',workspaceId:'studio',actorId:'staff'};
 const codec=createDisplayNameCodec({codec:createContactPointCodec({applicationId:'fixture-app',keyProvider:{getKey:()=>key},authorize:()=>true}),resolveKeyId:()=> 'fixture-key'});
 const value='Тестовый ученик 🎵';
 const sealed=await codec.seal(scope,'contact',value);
 const code=String.raw`require 'php/security-core/src/Envelope.php'; require 'php/crm-core/src/ContactPointCodec.php'; require 'php/crm-core/src/DisplayNameCodec.php'; $x=json_decode(stream_get_contents(STDIN),true,16,JSON_THROW_ON_ERROR); $c=new \SharedPlatform\Crm\ContactPointCodec('fixture-app',fn($id)=>base64_decode($x['key'],true),fn($s)=>true); $n=new \SharedPlatform\Crm\DisplayNameCodec($c,fn($s)=>'fixture-key'); echo json_encode(['value'=>$n->open($x['scope'],'contact',$x['sealed']),'sealed'=>$n->seal($x['scope'],'contact',$x['value'])],JSON_THROW_ON_ERROR);`;
 const run=spawnSync('php',['-r',code],{input:JSON.stringify({key:key.toString('base64'),scope,sealed,value}),encoding:'utf8',timeout:10000});
 assert.equal(run.status,0,run.stderr);
 const result=JSON.parse(run.stdout);
 assert.equal(result.value,value);
 assert.equal(await codec.open(scope,'contact',result.sealed),value);
 await assert.rejects(codec.open(scope,'other',result.sealed));
});

import {createProductionContactService,createMemoryContactStore} from '../packages/crm-core/index.js';
test('production CRM rejects missing protection dependencies',()=>{
 const options={applicationId:'fixture-app',store:createMemoryContactStore(),authorize:()=>true};
 assert.throws(()=>createProductionContactService(options),/encryption required/);
 const displayNameCodec={seal:async()=>'',open:async()=>''};
 assert.throws(()=>createProductionContactService({...options,displayNameCodec}),/write barrier required/);
 assert.throws(()=>createProductionContactService({...options,displayNameCodec,writeBarrier:{}}),/write barrier required/);
});

test('PHP production CRM requires both protection dependencies',()=>{
 const code=String.raw`require 'php/crm-core/src/ContactService.php'; $m=new ReflectionMethod(\SharedPlatform\Crm\ContactService::class,'production'); if(!$m->isStatic()||$m->getNumberOfRequiredParameters()!==5)exit(2); foreach(array_slice($m->getParameters(),3) as $p){if($p->allowsNull()||$p->isOptional())exit(3);} echo 'required';`;
 const run=spawnSync('php',['-r',code],{encoding:'utf8',timeout:10000});
 assert.equal(run.status,0,run.stderr);
 assert.equal(run.stdout,'required');
});

test('production CRM denies writes during maintenance without modifying records',async()=>{
 const store=createMemoryContactStore(),key=randomBytes(32),applicationId='fixture-app';
 const displayNameCodec=createDisplayNameCodec({codec:createContactPointCodec({applicationId,keyProvider:{getKey:()=>key},authorize:()=>true}),resolveKeyId:()=> 'fixture-key'});
 let maintenance=false;
 const writeBarrier={async withShared(scope,work){assert.deepEqual(scope,{applicationId,workspaceId:'studio'});if(maintenance)throw Error('maintenance active');return work();}};
 const crm=createProductionContactService({applicationId,store,authorize:()=>true,displayNameCodec,writeBarrier});
 const ctx={workspaceId:'studio',actorId:'staff'};
 const c=await crm.create(ctx,{displayName:'Synthetic'});
 maintenance=true;
 await assert.rejects(crm.create(ctx,{displayName:'Blocked'}),/maintenance active/);
 await assert.rejects(crm.update(ctx,c.id,1,{displayName:'Blocked'}),/maintenance active/);
 await assert.rejects(crm.archive(ctx,c.id,1),/maintenance active/);
 assert.equal((await crm.get(ctx,c.id)).revision,1);
 assert.equal((await crm.list(ctx)).entries.length,1);
 maintenance=false;
 assert.equal((await crm.update(ctx,c.id,1,{displayName:'Resumed'})).revision,2);
});
