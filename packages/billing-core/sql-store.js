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
