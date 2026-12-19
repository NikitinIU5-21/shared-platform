import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createControlKeyProvider} from '../packages/backup-core/control-key-provider.js';
import {createControlKeyEnvelope} from '../packages/backup-core/control-key-envelope.js';
test('BCK2 cross-runtime rotation and authenticated scope',()=>{
 const c={applicationId:'synthetic',environment:'test',purpose:'backup-control-catalog-v1',snapshotId:'a'.repeat(64),generation:1};
 const row=v=>({...c,keyId:'control',version:v,state:v===2?'active':'decrypt-only',key:Buffer.alloc(32,v)});
 const old=createControlKeyEnvelope({provider:createControlKeyProvider({active:()=>({...row(1),state:'active'}),resolve:(_,id,v)=>row(v)})});
 const next=createControlKeyEnvelope({provider:createControlKeyProvider({active:()=>row(2),resolve:(_,id,v)=>row(v)})});
 const plain=Buffer.from('synthetic cross-runtime snapshot');
 const bytes=old.encrypt({...c,bytes:plain});
 const php=String.raw`
 require 'php/backup-core/src/BackupControlKeyProvider.php';
 require 'php/backup-core/src/BackupControlKeyEnvelope.php';
 $input=json_decode(stream_get_contents(STDIN),true,32,JSON_THROW_ON_ERROR);
 $c=$input['context'];
 $row=static fn($v)=>$c+['keyId'=>'control','version'=>$v,'state'=>$v===2?'active':'decrypt-only','key'=>str_repeat(chr($v),32)];
 $p=new SharedPlatform\Backup\BackupControlKeyProvider(static fn()=>$row(2),static fn($s,$id,$v)=>$row($v));
 $e=new SharedPlatform\Backup\BackupControlKeyEnvelope($p);
 $b=base64_decode($input['bytes'],true);
 $plain=$e->decrypt($c,$b);
 try{$e->decrypt(array_replace($c,['generation'=>2]),$b);throw new LogicException('Wrong scope accepted');}catch(RuntimeException){}
 echo json_encode(['plain'=>base64_encode($plain),'bytes'=>base64_encode($e->encrypt($c,$plain))],JSON_THROW_ON_ERROR);
 `;
 const result=JSON.parse(execFileSync('php',['-r',php],{input:JSON.stringify({context:c,bytes:bytes.toString('base64')})}));
 assert.deepEqual(Buffer.from(result.plain,'base64'),plain);
 const returned=Buffer.from(result.bytes,'base64');
 assert.equal(returned.readBigUInt64BE(5),2n);
 assert.deepEqual(next.decrypt({...c,bytes:returned}),plain);
 assert.throws(()=>next.decrypt({...c,generation:2,bytes:returned}));
});
