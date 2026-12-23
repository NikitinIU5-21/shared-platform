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
 async refund(ctx,{paymentId,amount,currency,idempotencyKey}){const s=await scope(ctx,'refund.record');const m=money(amount,currency);if(!m.amount)throw new TypeError('Invalid refund');return store.refund(s,{id:randomUUID(),paymentId:identifier(paymentId),idempotencyKey:identifier(idempotencyKey),...m});},
 async grantPackage(ctx,{chargeId,lessons,idempotencyKey}){const s=await scope(ctx,'package.grant');if(!Number.isSafeInteger(lessons)||lessons<1||lessons>10000)throw new TypeError('Invalid lessons');return store.grantPackage(s,{id:randomUUID(),chargeId:identifier(chargeId),lessons,idempotencyKey:identifier(idempotencyKey)});},
 async consumeLesson(ctx,{packageId,visitId,idempotencyKey}){return store.consumeLesson(await scope(ctx,'package.consume'),{id:randomUUID(),packageId:identifier(packageId),visitId:identifier(visitId),idempotencyKey:identifier(idempotencyKey)});},
 async getPackage(ctx,id){return store.getPackage(await scope(ctx,'package.read'),identifier(id));},
 async getBalance(ctx,chargeId){return store.getBalance(await scope(ctx,'balance.read'),identifier(chargeId));},
 async getPrice(ctx,id){return store.getPrice(await scope(ctx,'price.read'),identifier(id));}
 };
}
// Synthetic fixture only; not durable.
export function createMemoryBillingStore(){
 const services=new Map(),prices=new Map(),operations=new Map();const key=(s,id)=>JSON.stringify([s.applicationId,s.workspaceId,id]);
 const scoped=s=>[...operations.entries()].filter(([k])=>{const [app,workspace]=JSON.parse(k);return app===s.applicationId&&workspace===s.workspaceId;}).map(([,v])=>v);
 const balance=(s,id)=>{const rows=scoped(s),charge=rows.find(v=>v.kind==='charge'&&v.id===id);if(!charge)return null;const paid=rows.filter(v=>v.chargeId===id).reduce((a,v)=>a+(v.kind==='payment'?BigInt(v.amount):v.kind==='refund'?-BigInt(v.amount):0n),0n);return {chargeId:id,amount:charge.amount,paid:Number(paid),outstanding:Number(BigInt(charge.amount)-paid),currency:charge.currency};};
 const packageBalance=(s,id)=>{const rows=scoped(s),p=rows.find(v=>v.kind==='package'&&v.id===id);return p?{...p,remaining:p.lessons-rows.filter(v=>v.kind==='lesson'&&v.packageId===id).length}:null;};
 return {
 async createService(s,r){services.set(key(s,r.id),{...r});return {...r};},
 async addPrice(s,r){if(!services.has(key(s,r.serviceId)))throw new Error('Service not found');prices.set(key(s,r.id),{...r});return {...r};},
 async charge(s,r){const k=key(s,r.idempotencyKey),old=operations.get(k);if(old){if(old.kind!=='charge'||old.contactId!==r.contactId||old.priceId!==r.priceId)throw new Error('Idempotency conflict');return {...old};}const price=prices.get(key(s,r.priceId));if(!price)throw new Error('Price not found');const entry={id:r.id,kind:'charge',contactId:r.contactId,priceId:r.priceId,amount:price.amount,currency:price.currency};operations.set(k,entry);return {...entry};},
 async recordPayment(s,r){const k=key(s,r.idempotencyKey),old=operations.get(k);if(old){if(old.kind!=='payment'||old.chargeId!==r.chargeId||old.amount!==r.amount||old.currency!==r.currency)throw new Error('Idempotency conflict');return {...old};}const scoped=[...operations.entries()].filter(([k])=>{const [app,workspace]=JSON.parse(k);return app===s.applicationId&&workspace===s.workspaceId;}).map(([,v])=>v);const charge=scoped.find(v=>v.kind==='charge'&&v.id===r.chargeId);if(!charge||charge.currency!==r.currency)throw new Error('Charge not found or currency mismatch');if(r.amount>balance(s,charge.id).outstanding)throw new Error('Payment exceeds outstanding balance');const entry={id:r.id,kind:'payment',chargeId:charge.id,contactId:charge.contactId,amount:r.amount,currency:r.currency};operations.set(k,entry);return {...entry};},
 async refund(s,r){const k=key(s,r.idempotencyKey),old=operations.get(k);if(old){if(old.kind!=='refund'||old.paymentId!==r.paymentId||old.amount!==r.amount||old.currency!==r.currency)throw new Error('Idempotency conflict');return {...old};}const rows=scoped(s),p=rows.find(v=>v.kind==='payment'&&v.id===r.paymentId);if(!p||p.currency!==r.currency)throw new Error('Payment not found or currency mismatch');const refunded=rows.filter(v=>v.kind==='refund'&&v.paymentId===p.id).reduce((a,v)=>a+v.amount,0);if(r.amount>p.amount-refunded)throw new Error('Refund exceeds payment');const entry={id:r.id,kind:'refund',paymentId:p.id,chargeId:p.chargeId,contactId:p.contactId,amount:r.amount,currency:r.currency};operations.set(k,entry);return {...entry};},
 async grantPackage(s,r){const k=key(s,r.idempotencyKey),old=operations.get(k);if(old){if(old.kind!=='package'||old.chargeId!==r.chargeId||old.lessons!==r.lessons)throw new Error('Idempotency conflict');return {...old};}const rows=scoped(s),c=rows.find(v=>v.kind==='charge'&&v.id===r.chargeId);if(!c||balance(s,c.id).outstanding!==0||rows.some(v=>v.kind==='package'&&v.chargeId===c.id))throw new Error('Charge unavailable for package');const entry={id:r.id,kind:'package',chargeId:c.id,contactId:c.contactId,serviceId:prices.get(key(s,c.priceId)).serviceId,lessons:r.lessons};operations.set(k,entry);return {...entry};},
 async consumeLesson(s,r){const k=key(s,r.idempotencyKey),old=operations.get(k);if(old){if(old.kind!=='lesson'||old.packageId!==r.packageId||old.visitId!==r.visitId)throw new Error('Idempotency conflict');return {...old};}const p=packageBalance(s,r.packageId);if(!p||p.remaining<1||balance(s,p.chargeId).outstanding!==0)throw new Error('Package unavailable');if(scoped(s).some(v=>v.kind==='lesson'&&v.visitId===r.visitId&&v.contactId===p.contactId))throw new Error('Visit already consumed');const entry={id:r.id,kind:'lesson',packageId:p.id,contactId:p.contactId,visitId:r.visitId};operations.set(k,entry);return {...entry};},
 async getPackage(s,id){return packageBalance(s,id);},
 async getBalance(s,id){return balance(s,id);},
 async getPrice(s,id){const r=prices.get(key(s,id));return r?{...r}:null;}
 };
}
