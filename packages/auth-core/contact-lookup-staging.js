import {createHmac,timingSafeEqual} from 'node:crypto';
import {decryptBytes} from '@nikitiniu5-21/security-core';
const id=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[^\x21-\x7e]/.test(v);
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const channels=new Set(['email','phone','telegram','max']);
const hmac=(key,value)=>createHmac('sha256',key).update(value,'utf8').digest('hex');
export function createContactLookupStaging({applicationId,store,sourceKey,targetKey,keyProvider,authorize,canSwitch,canActivate}){
  if(!id(applicationId)||!Buffer.isBuffer(sourceKey)||sourceKey.length<32||!Buffer.isBuffer(targetKey)||targetKey.length<32||typeof keyProvider?.getKey!=='function'||typeof authorize!=='function'||!['stageOne','count'].every(k=>typeof store?.[k]==='function'))throw new TypeError('Invalid contact lookup staging configuration');
  const source=Buffer.from(sourceKey),target=Buffer.from(targetKey);
  const marker='contact-lookup-staging-v1\0'+applicationId;
  const sourceTag=hmac(source,marker),targetTag=hmac(target,marker);
  if(sourceTag===targetTag)throw new TypeError('Lookup keys must differ');
  const c={applicationId,sourceTag,targetTag};
  async function allow(action,context){if(await authorize({...c,action,context})!==true)throw new Error('Contact lookup staging forbidden');}
  function transform(row){
    if(!id(row?.subjectId)||!id(row.contactId)||row.contactId.length!==36||!channels.has(row.channel)||!hex(row.lookupDigest))throw new Error('Invalid contact staging row');
    let key,plain;
    try{
      key=keyProvider.getKey(row.envelope.keyId);
      plain=decryptBytes(row.envelope,{key,keyId:row.envelope.keyId,context:{applicationId,ownerId:row.subjectId,objectId:row.contactId}});
      const value=JSON.parse(plain.toString('utf8'))?.value;
      if(typeof value!=='string'||!value||Buffer.byteLength(value)>256||/[\x00-\x1f\x7f]/.test(value))throw new Error('Invalid contact payload');
      const message=[applicationId,row.channel,value].join('\0');
      if(!timingSafeEqual(Buffer.from(hmac(source,message),'hex'),Buffer.from(row.lookupDigest,'hex')))throw new Error('Contact source digest mismatch');
      return hmac(target,message);
    }finally{key?.fill(0);plain?.fill(0);}
  }
  return {
    async restartCampaign({context}={}){
      await allow('lookup_campaign_restart',context);
      if(typeof canActivate!=='function'||typeof store.restartCampaign!=='function'||await canActivate({...c,context})!==true)throw new Error('Contact lookup deployment gate required');
      return store.restartCampaign(c);
    },
    async consolidationStatus({context}={}){
      await allow('lookup_stage_count',context);
      return store.consolidationStatus(c);
    },
    async beginConsolidation({context}={}){
      await allow('lookup_consolidation_begin',context);
      if(typeof canSwitch!=='function'||await canSwitch({...c,context})!==true)throw new Error('Contact lookup maintenance barrier required');
      return store.beginConsolidation(c);
    },
    async consolidateBatch({context,limit=20}={}){
      if(!Number.isInteger(limit)||limit<1||limit>50)throw new TypeError('Invalid consolidation limit');
      let moved=0;
      for(;moved<limit;moved++){
        await allow('lookup_consolidation_run',context);
        if(typeof canSwitch!=='function'||await canSwitch({...c,context})!==true)throw new Error('Contact lookup maintenance barrier required');
        const ok=await store.consolidateOne(c,transform);if(ok===false)break;if(ok!==true)throw new Error('Invalid consolidation result');
      }
      return {batchMoved:moved,...await store.consolidationStatus(c)};
    },
    async finishConsolidation({context}={}){
      await allow('lookup_consolidation_finish',context);
      if(typeof canSwitch!=='function'||await canSwitch({...c,context})!==true)throw new Error('Contact lookup maintenance barrier required');
      return store.finishConsolidation(c);
    },
    async onlineStatus({context}={}){
      await allow('lookup_stage_count',context);
      if(typeof store.onlineStatus!=='function')throw new Error('Online contact lookup unsupported');
      return store.onlineStatus(c);
    },
    async activateIndex({context,expectedActiveIndex,activeIndex}={}){
      if(!['source','target'].includes(expectedActiveIndex)||!['source','target'].includes(activeIndex)||expectedActiveIndex===activeIndex)throw new TypeError('Invalid online cutover');
      await allow('lookup_online_activate',context);
      if(typeof canActivate!=='function'||typeof store.activateIndex!=='function'||await canActivate({...c,expectedActiveIndex,activeIndex,context})!==true)throw new Error('Contact lookup deployment gate required');
      return store.activateIndex({...c,expectedActiveIndex,activeIndex});
    },
    async switchIndex({context,expectedCount}={}){
      if(!Number.isInteger(expectedCount)||expectedCount<0||expectedCount>500)throw new TypeError('Invalid cutover count (maximum 500)');
      await allow('lookup_stage_switch',context);
      if(typeof canSwitch!=='function'||typeof store.switchIndex!=='function'||await canSwitch({...c,expectedCount,context})!==true)throw new Error('Contact lookup maintenance barrier required');
      return store.switchIndex({...c,expectedCount},transform);
    },
    async status({context}={}){await allow('lookup_stage_count',context);return store.count(c);},
    async runBatch({context,limit=20}={}){
      if(!Number.isInteger(limit)||limit<1||limit>50)throw new TypeError('Invalid staging limit');
      let staged=0;await allow('lookup_stage_run',context);
      for(;staged<limit;staged++){
        await allow('lookup_stage_run',context);
        const ok=await store.stageOne(c,transform);if(ok===false)break;if(ok!==true)throw new Error('Invalid staging result');
      }
      return {staged,...await store.count(c)};
    }
  };
}
