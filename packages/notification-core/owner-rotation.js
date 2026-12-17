import {createHmac} from 'node:crypto';
const id=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[^\x21-\x7e]/.test(v);
const digest=(key,app,v)=>createHmac('sha256',key).update(['notification-owner-v1',app,v].join('\0')).digest('hex');
export function createNotificationOwnerRotation({applicationId,sourceKey,targetKey,store,authorize,canMaintain}){
  if(!id(applicationId)||!Buffer.isBuffer(sourceKey)||sourceKey.length!==32||!Buffer.isBuffer(targetKey)||targetKey.length!==32||sourceKey.equals(targetKey)||typeof store?.switchOwners!=='function'||typeof authorize!=='function'||typeof canMaintain!=='function')throw new TypeError('Invalid notification owner rotation configuration');
  const source=Buffer.from(sourceKey),target=Buffer.from(targetKey);
  return {async switchOwners({ownerIds,expectedJobs,expectedPreferences,context}={}){
    if(!Array.isArray(ownerIds)||ownerIds.length>1000||!ownerIds.every(id)||new Set(ownerIds).size!==ownerIds.length||![expectedJobs,expectedPreferences].every(v=>Number.isSafeInteger(v)&&v>=0&&v<=5000)||expectedJobs+expectedPreferences>5000)throw new TypeError('Invalid notification owner rotation scope');
    const scope={applicationId,action:'notification_owner_switch',expectedJobs,expectedPreferences,context};
    if(await authorize(scope)!==true)throw new Error('Notification owner rotation forbidden');
    if(await canMaintain(scope)!==true)throw new Error('Notification maintenance barrier required');
    const mapping=ownerIds.map(v=>({source:digest(source,applicationId,v),target:digest(target,applicationId,v)}));
    return store.switchOwners({applicationId,mapping,expectedJobs,expectedPreferences});
  }};
}
