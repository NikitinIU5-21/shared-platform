import {createHmac,timingSafeEqual} from 'node:crypto';
import {decryptBytes} from '@nikitiniu5-21/security-core';
const id=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[^\x21-\x7e]/.test(v);
const numeric=v=>typeof v==='string'&&/^[1-9][0-9]{0,15}$/.test(v)&&Number(v)<=4503599627370495;
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const hmac=(k,parts)=>createHmac('sha256',k).update(parts.join('\0')).digest('hex');
export function createBotLookupRotation({applicationId,channel,botId,sourceKey,targetKey,keyProvider,store,authorize,canMaintain}){
  if(!id(applicationId)||!['telegram','max'].includes(channel)||!numeric(botId)||!Buffer.isBuffer(sourceKey)||sourceKey.length!==32||!Buffer.isBuffer(targetKey)||targetKey.length!==32||typeof keyProvider?.getKey!=='function'||typeof authorize!=='function'||typeof canMaintain!=='function'||!['begin','status','moveOne','finish'].every(k=>typeof store?.[k]==='function'))throw new TypeError('Invalid bot lookup rotation configuration');
  const source=Buffer.from(sourceKey),target=Buffer.from(targetKey),marker=['bot-lookup-rotation-v1',applicationId,channel,botId];
  const c={applicationId,channel,botId,sourceTag:hmac(source,marker),targetTag:hmac(target,marker)};
  if(c.sourceTag===c.targetTag)throw new TypeError('Lookup keys must differ');
  async function allow(action,context,maintenance=true){
    if(await authorize({...c,action,context})!==true)throw new Error('Bot lookup rotation forbidden');
    if(maintenance&&await canMaintain({...c,action,context})!==true)throw new Error('Bot maintenance barrier required');
  }
  function transform(row){
    if(!id(row.subjectId)||!hex(row.attemptId)||!hex(row.digest))throw new Error('Invalid bot lookup row');
    let key,plain;
    try{
      key=keyProvider.getKey(row.envelope.keyId);
      plain=decryptBytes(row.envelope,{key,keyId:row.envelope.keyId,context:{applicationId,ownerId:row.subjectId,objectId:channel+':'+botId+':'+row.attemptId}});
      const value=plain.toString('utf8');
      if(!numeric(value))throw new Error('Invalid bot destination');
      const parts=[channel==='telegram'?'telegram-chat-v1':'max-user-v1',applicationId,botId,value];
      if(!timingSafeEqual(Buffer.from(hmac(source,parts),'hex'),Buffer.from(row.digest,'hex')))throw new Error('Bot source digest mismatch');
      return hmac(target,parts);
    }finally{key?.fill(0);plain?.fill(0);}
  }
  return {
    async begin({context}={}){await allow('bot_lookup_begin',context);return store.begin(c);},
    async status({context}={}){await allow('bot_lookup_status',context,false);return store.status(c);},
    async runBatch({context,limit=20}={}){
      if(!Number.isInteger(limit)||limit<1||limit>50)throw new TypeError('Invalid rotation limit');
      await allow('bot_lookup_run',context);
      let batchMoved=0;
      for(;batchMoved<limit;batchMoved++){
        await allow('bot_lookup_run',context);
        const ok=await store.moveOne(c,transform);if(ok===false)break;if(ok!==true)throw new Error('Invalid rotation result');
      }
      return {batchMoved,...await store.status(c)};
    },
    async finish({context}={}){await allow('bot_lookup_finish',context);return store.finish(c);}
  };
}
