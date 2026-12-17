import {createHmac} from 'node:crypto';
const id=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[^\x21-\x7e]/.test(v);
export function createRateKeyRotation({applicationId,sourceKey,targetKey,store,authorize,canMaintain}){
  if(!id(applicationId)||!Buffer.isBuffer(sourceKey)||sourceKey.length!==32||!Buffer.isBuffer(targetKey)||targetKey.length!==32||sourceKey.equals(targetKey)||!['status','switchKey'].every(k=>typeof store?.[k]==='function')||typeof authorize!=='function'||typeof canMaintain!=='function')throw new TypeError('Invalid rate key rotation');
  const tag=k=>createHmac('sha256',k).update(['notification-rate-key-v1',applicationId].join('\0')).digest('hex');
  const c={applicationId,sourceTag:tag(sourceKey),targetTag:tag(targetKey)};
  async function allow(action,context,maintenance=false){
    const s={...c,action,context};if(await authorize(s)!==true)throw new Error('Rate key rotation forbidden');
    if(maintenance&&await canMaintain(s)!==true)throw new Error('Rate key maintenance barrier required');
  }
  return {
    async status({context}={}){await allow('rate_key_status',context);return store.status(c);},
    async switchKey({context}={}){await allow('rate_key_switch',context,true);return store.switchKey(c);}
  };
}
