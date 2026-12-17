import {createHmac} from 'node:crypto';
const id=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[^\x21-\x7e]/.test(v);
export function createIdempotencyRotation({applicationId,sourceKey,targetKey,store,authorize,canMaintain,canRetire}){
  if(!id(applicationId)||!Buffer.isBuffer(sourceKey)||sourceKey.length!==32||!Buffer.isBuffer(targetKey)||targetKey.length!==32||sourceKey.equals(targetKey)||!['begin','status','finish'].every(k=>typeof store?.[k]==='function')||typeof authorize!=='function'||typeof canMaintain!=='function'||typeof canRetire!=='function')throw new TypeError('Invalid idempotency rotation');
  const tag=k=>createHmac('sha256',k).update(['notification-idempotency-key-v1',applicationId].join('\0')).digest('hex');
  const c={applicationId,sourceTag:tag(sourceKey),targetTag:tag(targetKey)};
  async function allow(action,context,maintenance=true){
    const s={...c,action,context};if(await authorize(s)!==true)throw new Error('Idempotency rotation forbidden');
    if(maintenance&&await canMaintain(s)!==true)throw new Error('Idempotency maintenance barrier required');
    if(action==='idempotency_finish'&&await canRetire(s)!==true)throw new Error('Idempotency replay barrier required');
  }
  return {
    async begin({context}={}){await allow('idempotency_begin',context);return store.begin(c);},
    async status({context}={}){await allow('idempotency_status',context,false);return store.status(c);},
    async finish({context}={}){await allow('idempotency_finish',context);return store.finish(c);}
  };
}
