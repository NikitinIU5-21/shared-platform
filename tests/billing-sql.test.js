import test from 'node:test';
import assert from 'node:assert/strict';
import {createSqlBillingStore} from '../packages/billing-core/sql-store.js';
test('SQL ledger persists once and reconstructs balance',async()=>{
 const rows=[],prices=[{id:'price',service_id:'service',amount:'6000',currency:'RUB'}];
 const driver={async transaction(fn){const snapshot=rows.slice();try{return await fn({async query(sql){if(sql.includes('FOR UPDATE'))return [{workspace_id:'w'}];if(sql.includes('FROM billing_operation'))return rows.slice();if(sql.includes('FROM billing_price'))return prices;throw Error(sql);},async execute(sql,p){assert.match(sql,/INSERT INTO billing_operation/);rows.push({sequence_no:p[2],idempotency_key:p[4],payload:p[8]});return 1;}});}catch(e){rows.splice(0,rows.length,...snapshot);throw e;}}};
 const s={applicationId:'app',workspaceId:'w',actorId:'actor'},store=createSqlBillingStore(driver);
 const c=await store.charge(s,{id:'charge',contactId:'contact',priceId:'price',idempotencyKey:'c'});
 const p={id:'payment',chargeId:c.id,amount:4000,currency:'RUB',idempotencyKey:'p'};
 await store.recordPayment(s,p);await store.recordPayment(s,{...p,id:'retry'});
 assert.equal(rows.length,2);
 assert.equal((await createSqlBillingStore(driver).getBalance(s,c.id)).outstanding,2000);
 await assert.rejects(store.recordPayment(s,{...p,idempotencyKey:'over'}),/exceeds/);
 assert.equal(rows.length,2);
 await store.refund(s,{id:'refund',paymentId:p.id,amount:1000,currency:'RUB',idempotencyKey:'r'});
 assert.equal((await store.getBalance(s,c.id)).outstanding,3000);
});
