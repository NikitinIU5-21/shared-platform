import {randomUUID} from 'node:crypto';
const identifier=v=>{if(typeof v!=='string'||!v.trim()||v.length>128)throw new TypeError('Invalid reference');return v;};
export function money(amount,currency){if(!Number.isSafeInteger(amount)||amount<0||typeof currency!=='string'||!/^[A-Z]{3}$/.test(currency))throw new TypeError('Invalid money');return {amount,currency};}
export function createBillingService({applicationId,store,authorize}){
 identifier(applicationId);if(!store||typeof authorize!=='function')throw new TypeError('Invalid configuration');
 async function scope(ctx,action){const s={applicationId,workspaceId:identifier(ctx?.workspaceId),actorId:identifier(ctx?.actorId)};if(await authorize(s,action)!==true)throw new Error('Forbidden');return s;}
 return {
 async createService(ctx,{name}){const s=await scope(ctx,'catalog.create');return store.createService(s,{id:randomUUID(),name:identifier(name)});},
 async addPrice(ctx,{serviceId,amount,currency}){const s=await scope(ctx,'price.create');return store.addPrice(s,{id:randomUUID(),serviceId:identifier(serviceId),...money(amount,currency)});},
 async charge(ctx,{contactId,priceId,idempotencyKey}){const s=await scope(ctx,'charge.create');return store.charge(s,{id:randomUUID(),contactId:identifier(contactId),priceId:identifier(priceId),idempotencyKey:identifier(idempotencyKey)});},
 async recordPayment(ctx,{chargeId,amount,currency,idempotencyKey}){const s=await scope(ctx,'payment.record');const m=money(amount,currency);if(!m.amount)throw new TypeError('Invalid payment');return store.recordPayment(s,{id:randomUUID(),chargeId:identifier(chargeId),idempotencyKey:identifier(idempotencyKey),...m});},
 async getPrice(ctx,id){return store.getPrice(await scope(ctx,'price.read'),identifier(id));}
 };
}
// Synthetic fixture only; not durable.
export function createMemoryBillingStore(){
 const services=new Map(),prices=new Map(),operations=new Map();const key=(s,id)=>JSON.stringify([s.applicationId,s.workspaceId,id]);
 return {
 async createService(s,r){services.set(key(s,r.id),{...r});return {...r};},
 async addPrice(s,r){if(!services.has(key(s,r.serviceId)))throw new Error('Service not found');prices.set(key(s,r.id),{...r});return {...r};},
 async charge(s,r){const k=key(s,r.idempotencyKey),old=operations.get(k);if(old){if(old.kind!=='charge'||old.contactId!==r.contactId||old.priceId!==r.priceId)throw new Error('Idempotency conflict');return {...old};}const price=prices.get(key(s,r.priceId));if(!price)throw new Error('Price not found');const entry={id:r.id,kind:'charge',contactId:r.contactId,priceId:r.priceId,amount:price.amount,currency:price.currency};operations.set(k,entry);return {...entry};},
 async recordPayment(s,r){const k=key(s,r.idempotencyKey),old=operations.get(k);if(old){if(old.kind!=='payment'||old.chargeId!==r.chargeId||old.amount!==r.amount||old.currency!==r.currency)throw new Error('Idempotency conflict');return {...old};}const scoped=[...operations.entries()].filter(([k])=>{const [app,workspace]=JSON.parse(k);return app===s.applicationId&&workspace===s.workspaceId;}).map(([,v])=>v);const charge=scoped.find(v=>v.kind==='charge'&&v.id===r.chargeId);if(!charge||charge.currency!==r.currency)throw new Error('Charge not found or currency mismatch');const paid=scoped.filter(v=>v.kind==='payment'&&v.chargeId===charge.id).reduce((a,v)=>a+v.amount,0);if(r.amount>charge.amount-paid)throw new Error('Payment exceeds outstanding balance');const entry={id:r.id,kind:'payment',chargeId:charge.id,contactId:charge.contactId,amount:r.amount,currency:r.currency};operations.set(k,entry);return {...entry};},
 async getPrice(s,id){const r=prices.get(key(s,id));return r?{...r}:null;}
 };
}
