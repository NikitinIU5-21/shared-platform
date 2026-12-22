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
 const run=spawnSync('php',['-r',code],{input:JSON.stringify({key:key.toString('base64'),scope:r,envelope,value}),encoding:'utf8',timeout:10000});
 assert.equal(run.status,0,run.stderr);
 const result=JSON.parse(run.stdout);
 assert.equal(result.value,value);
 assert.equal(await codec.open(r,result.envelope),value);
 await assert.rejects(codec.open({...r,contactId:'other'},result.envelope));
});
