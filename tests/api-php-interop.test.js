import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createProviderSecretCodec} from '../packages/api-core/provider-secrets.js';
test('PHP and Node provider token envelopes interoperate',t=>{
 if(spawnSync('php',['-v']).error){if(process.env.REQUIRE_PHP_API==='1')assert.fail('PHP required');return t.skip('PHP unavailable');}
 const script=String.raw`require 'php/security-core/src/Envelope.php'; require 'packages/api-core/ProviderSecrets.php'; $input=json_decode(stream_get_contents(STDIN),true,512,JSON_THROW_ON_ERROR); $codec=new SharedPlatform\ApiCore\ProviderSecrets('music',fn($id)=>str_repeat(chr(7),32)); $token=$codec->open('w','mvsep',$input); echo json_encode(['token'=>$token,'envelope'=>$codec->seal('w','mvsep','k1',$token)],JSON_THROW_ON_ERROR);`;
 const codec=createProviderSecretCodec({applicationId:'music',resolveKey:()=>Buffer.alloc(32,7)});
 return (async()=>{
 const scope={workspaceId:'w',provider:'mvsep'},token='synthetic-token';
 const envelope=await codec.seal({...scope,keyId:'k1',token});
 const r=spawnSync('php',['-r',script],{input:JSON.stringify(envelope),encoding:'utf8'});
 assert.equal(r.status,0,r.stderr);const output=JSON.parse(r.stdout);assert.equal(output.token,token);
 assert.equal(await codec.open({...scope,envelope:output.envelope}),token);
 })();
});
