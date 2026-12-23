import {createHash} from 'node:crypto';
function key(kind,subscriptionId,period){if(typeof subscriptionId!=='string'||!subscriptionId.trim()||subscriptionId.length>128||typeof period!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(period))throw new TypeError('Invalid subscription period');return 'renewal:'+kind+':'+createHash('sha256').update(JSON.stringify([subscriptionId,period])).digest('hex');}
// Consumer owns subscription configuration, schedule and authorization.
export function createRenewalHandler(billing){
 return {
 async chargePeriod(ctx,{subscriptionId,period,contactId,priceId}){return billing.charge(ctx,{contactId,priceId,idempotencyKey:key('charge',subscriptionId,period)});},
 async activatePeriod(ctx,{subscriptionId,period,contactId,priceId,lessons}){const charge=await billing.charge(ctx,{contactId,priceId,idempotencyKey:key('charge',subscriptionId,period)});return billing.grantPackage(ctx,{chargeId:charge.id,lessons,idempotencyKey:key('package',subscriptionId,period)});}
 };
}
