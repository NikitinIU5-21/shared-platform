import {createHmac} from 'node:crypto';
const id=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[^\x21-\x7e]/.test(v);
export function createNotificationLookupInventory({applicationId,ownerLookupKey,store,authorize}){
  if(!id(applicationId)||!Buffer.isBuffer(ownerLookupKey)||ownerLookupKey.length!==32||typeof store?.inspect!=='function'||typeof authorize!=='function')throw new TypeError('Invalid notification lookup inventory configuration');
  const key=Buffer.from(ownerLookupKey);
  return {async inspect({ownerIds,context}={}){
    if(!Array.isArray(ownerIds)||ownerIds.length>1000||!ownerIds.every(id)||new Set(ownerIds).size!==ownerIds.length)throw new TypeError('Invalid owner inventory (maximum 1000 distinct IDs)');
    if(await authorize({applicationId,action:'notification_lookup_inventory',context})!==true)throw new Error('Notification lookup inventory forbidden');
    const ownerDigests=ownerIds.map(v=>createHmac('sha256',key).update(['notification-owner-v1',applicationId,v].join('\0')).digest('hex'));
    return store.inspect({applicationId,ownerDigests});
  }};
}
