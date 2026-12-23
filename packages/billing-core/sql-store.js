// Driver contract: transaction(fn), tx.query(sql, params), tx.execute(sql, params).
// Scope rows must be provisioned by the consumer before use.
export function createSqlBillingCatalog(driver){
 if(typeof driver?.transaction!=='function')throw new TypeError('Invalid driver');
 const params=s=>[s.applicationId,s.workspaceId];
 async function lock(tx,s){const rows=await tx.query('SELECT workspace_id FROM billing_scope WHERE application_id=? AND workspace_id=? FOR UPDATE',params(s));if(rows.length!==1)throw new Error('Billing scope not provisioned');}
 return {
 async createService(s,r){return driver.transaction(async tx=>{await lock(tx,s);await tx.execute('INSERT INTO billing_service (application_id,workspace_id,id,name) VALUES (?,?,?,?)',[...params(s),r.id,r.name]);return {...r};});},
 async addPrice(s,r){return driver.transaction(async tx=>{await lock(tx,s);const rows=await tx.query('SELECT id FROM billing_service WHERE application_id=? AND workspace_id=? AND id=?',[...params(s),r.serviceId]);if(rows.length!==1)throw new Error('Service not found');await tx.execute('INSERT INTO billing_price (application_id,workspace_id,id,service_id,amount,currency) VALUES (?,?,?,?,?,?)',[...params(s),r.id,r.serviceId,r.amount,r.currency]);return {...r};});},
 async getPrice(s,id){return driver.transaction(async tx=>{const rows=await tx.query('SELECT id,service_id,amount,currency FROM billing_price WHERE application_id=? AND workspace_id=? AND id=?',[...params(s),id]);if(!rows.length)return null;const r=rows[0],amount=Number(r.amount);if(!Number.isSafeInteger(amount)||amount<0)throw new Error('Invalid stored amount');return {id:r.id,serviceId:r.service_id,amount,currency:r.currency};});}
 };
}

 // Reuse the same domain rules for SQL and synthetic storage.
import {createMemoryBillingStore} from './index.js';
export function createSqlBillingStore(driver){
 const catalog=createSqlBillingCatalog(driver);
 async function run(s,method,arg,write){
  return driver.transaction(async tx=>{
   const scope=[s.applicationId,s.workspaceId];
   const locks=await tx.query('SELECT workspace_id FROM billing_scope WHERE application_id=? AND workspace_id=? FOR UPDATE',scope);
   if(locks.length!==1)throw new Error('Billing scope not provisioned');
   const rows=await tx.query('SELECT sequence_no,idempotency_key,payload FROM billing_operation WHERE application_id=? AND workspace_id=? ORDER BY sequence_no',scope);
   const prices=await tx.query('SELECT id,service_id,amount,currency FROM billing_price WHERE application_id=? AND workspace_id=?',scope);
   const mem=createMemoryBillingStore();
   for(const p of prices){await mem.createService(s,{id:p.service_id,name:'stored'});await mem.addPrice(s,{id:p.id,serviceId:p.service_id,amount:Number(p.amount),currency:p.currency});}
   for(const row of rows){const {method:m,input}=JSON.parse(row.payload);if(!['charge','recordPayment','refund','grantPackage','consumeLesson'].includes(m))throw new Error('Invalid ledger operation');await mem[m](s,input);}
   const result=await mem[method](s,arg);
   if(write&&!rows.some(r=>r.idempotency_key===arg.idempotencyKey)){
    const seq=BigInt(rows.at(-1)?.sequence_no??0)+1n;
    await tx.execute('INSERT INTO billing_operation (application_id,workspace_id,sequence_no,id,idempotency_key,actor_id,contact_id,kind,payload) VALUES (?,?,?,?,?,?,?,?,?)',[...scope,seq.toString(),result.id,arg.idempotencyKey,s.actorId,result.contactId,result.kind,JSON.stringify({method,input:arg})]);
   }
   return result;
  });
 }
 return {...catalog,charge:(s,r)=>run(s,'charge',r,true),recordPayment:(s,r)=>run(s,'recordPayment',r,true),refund:(s,r)=>run(s,'refund',r,true),grantPackage:(s,r)=>run(s,'grantPackage',r,true),consumeLesson:(s,r)=>run(s,'consumeLesson',r,true),getBalance:(s,id)=>run(s,'getBalance',id,false),getPackage:(s,id)=>run(s,'getPackage',id,false),listOperations:(s,r)=>run(s,'listOperations',r,false)};
}
