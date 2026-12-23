import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createMemoryBillingStore} from '../packages/billing-core/index.js';
const php=spawnSync('php',['-v']);
test('PHP billing lint and ledger parity',{skip:!!php.error},async()=>{
 for(const file of ['BillingService','Ledger','PdoBillingStore','Renewal']){const r=spawnSync('php',['-l','packages/billing-core/php/'+file+'.php'],{encoding:'utf8'});assert.equal(r.status,0,r.stdout+r.stderr);}
 const prices={price:{amount:6000,currency:'RUB',serviceId:'service'}};
 const ops=[['charge',{id:'c',contactId:'contact',priceId:'price',idempotencyKey:'c'}],['recordPayment',{id:'p',chargeId:'c',amount:6000,currency:'RUB',idempotencyKey:'p'}],['grantPackage',{id:'g',chargeId:'c',lessons:2,idempotencyKey:'g'}],['consumeLesson',{id:'v',packageId:'g',visitId:'visit',idempotencyKey:'v'}],['refund',{id:'r',paymentId:'p',amount:1000,currency:'RUB',idempotencyKey:'r'}]];
 const s={applicationId:'app',workspaceId:'w',actorId:'a'},mem=createMemoryBillingStore();await mem.createService(s,{id:'service',name:'test'});await mem.addPrice(s,{id:'price',...prices.price});
 const entries=[];for(const [m,r] of ops)entries.push(await mem[m](s,r));
 const expected={entries,balance:await mem.getBalance(s,'c'),package:await mem.getPackage(s,'g')};
 const code='require "packages/billing-core/php/Ledger.php"; $d=json_decode(stream_get_contents(STDIN),true,512,JSON_THROW_ON_ERROR); $l=new \\SharedPlatform\\Billing\\Ledger($d["prices"]); $entries=[]; foreach($d["ops"] as [$m,$r])$entries[]=$l->apply($m,$r); echo json_encode(["entries"=>$entries,"balance"=>$l->balance("c"),"package"=>$l->packageBalance("g")],JSON_THROW_ON_ERROR);';
 const r=spawnSync('php',['-r',code],{input:JSON.stringify({prices,ops}),encoding:'utf8'});assert.equal(r.status,0,r.stderr);assert.deepEqual(JSON.parse(r.stdout),expected);
});
