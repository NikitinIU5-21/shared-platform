import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createRenewalHandler} from '../packages/billing-core/renewal.js';
import {createBillingService,createMemoryBillingStore} from '../packages/billing-core/index.js';
test('renewal requires payment and is idempotent',async()=>{
 const b=createBillingService({applicationId:'app',store:createMemoryBillingStore(),authorize:()=>true}),ctx={workspaceId:'w',actorId:'a'};
 const s=await b.createService(ctx,{name:'lesson'}),p=await b.addPrice(ctx,{serviceId:s.id,amount:6000,currency:'RUB'});
 const h=createRenewalHandler(b),r={subscriptionId:'synthetic',period:'2027-01',contactId:'contact',priceId:p.id,lessons:4};
 const c=await h.chargePeriod(ctx,r);assert.deepEqual(await h.chargePeriod(ctx,r),c);await assert.rejects(h.activatePeriod(ctx,r));
 await b.recordPayment(ctx,{chargeId:c.id,amount:6000,currency:'RUB',idempotencyKey:'pay'});
 const g=await h.activatePeriod(ctx,r);assert.deepEqual(await h.activatePeriod(ctx,r),g);
 assert.notEqual((await h.chargePeriod(ctx,{...r,period:'2027-02'})).id,c.id);
 await assert.rejects(h.chargePeriod(ctx,{...r,period:'2027-13'}));
});
test('PHP renewal key matches Node',{skip:!!spawnSync('php',['-v']).error},async()=>{
 const r={subscriptionId:'абонемент/1',period:'2027-01',contactId:'contact',priceId:'price'};
 const expected=await createRenewalHandler({charge:(_,v)=>v}).chargePeriod({},r);
 const code='require "packages/billing-core/php/BillingService.php"; require "packages/billing-core/php/Renewal.php"; $store=new class {public function charge($s,$r){unset($r["id"]);return $r;}}; $b=new \\SharedPlatform\\Billing\\BillingService("app",$store,fn()=>true); $h=new \\SharedPlatform\\Billing\\Renewal($b); echo json_encode($h->chargePeriod(["workspaceId"=>"w","actorId"=>"a"],json_decode(stream_get_contents(STDIN),true)));';
 const result=spawnSync('php',['-r',code],{input:JSON.stringify(r),encoding:'utf8'});assert.equal(result.status,0,result.stderr);assert.deepEqual(JSON.parse(result.stdout),expected);
});
