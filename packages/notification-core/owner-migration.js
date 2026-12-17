import {createHmac} from 'node:crypto';
const id=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[^\x21-\x7e]/.test(v);
const digest=(key,parts)=>createHmac('sha256',key).update(parts.join('\0')).digest('hex');
export function createNotificationOwnerMigration({applicationId,sourceKey,targetKey,store,authorize,canMaintain}){
  if(!id(applicationId)||!Buffer.isBuffer(sourceKey)||sourceKey.length!==32||!Buffer.isBuffer(targetKey)||targetKey.length!==32||sourceKey.equals(targetKey)||!['begin','stage','seal','move','status','finish'].every(k=>typeof store?.[k]==='function')||typeof authorize!=='function'||typeof canMaintain!=='function')throw new TypeError('Invalid notification owner migration');
  const source=Buffer.from(sourceKey),target=Buffer.from(targetKey);
  const c={applicationId,sourceTag:digest(source,['notification-owner-key-v1',applicationId]),targetTag:digest(target,['notification-owner-key-v1',applicationId])};
  async function allow(action,context,maintenance=true){
    const s={...c,action,context};if(await authorize(s)!==true)throw new Error('Notification owner migration forbidden');
    if(maintenance&&await canMaintain(s)!==true)throw new Error('Notification maintenance barrier required');
  }
  return {
    async begin({context}={}){await allow('owner_migration_begin',context);return store.begin(c);},
    async stage({context,ownerIds}={}){
      if(!Array.isArray(ownerIds)||ownerIds.length<1||ownerIds.length>1000||!ownerIds.every(id)||new Set(ownerIds).size!==ownerIds.length)throw new TypeError('Invalid owner mapping batch');
      await allow('owner_migration_stage',context);
      const mapping=ownerIds.map(v=>({source:digest(source,['notification-owner-v1',applicationId,v]),target:digest(target,['notification-owner-v1',applicationId,v])}));
      return store.stage(c,mapping);
    },
    async seal({context}={}){await allow('owner_migration_seal',context);return store.seal(c);},
    async runBatch({context,limit=20}={}){
      if(!Number.isInteger(limit)||limit<1||limit>50)throw new TypeError('Invalid owner migration limit');
      await allow('owner_migration_run',context);
      return store.move(c,limit);
    },
    async status({context}={}){await allow('owner_migration_status',context,false);return store.status(c);},
    async finish({context}={}){await allow('owner_migration_finish',context);return store.finish(c);}
  };
}
