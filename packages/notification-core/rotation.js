import {rotateEnvelope} from '@nikitiniu5-21/security-core/rotation';
const id=(v,max=256)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const bot=v=>typeof v==='string'&&/^[1-9][0-9]{0,15}$/.test(v);
const kinds=['queue','telegram_bindings','telegram_attempts','max_bindings','max_attempts'];
export function createNotificationRotation({applicationId,store,keyProvider,authorize}){
  if(!id(applicationId)||typeof store?.rotateOne!=='function'||typeof store?.countRemaining!=='function'||typeof keyProvider?.getKey!=='function'||typeof keyProvider?.getActiveKey!=='function'||!id(keyProvider.activeKeyId,128)||typeof authorize!=='function')throw new TypeError('Invalid notification rotation configuration');
  const targetKeyId=keyProvider.activeKeyId;
  async function scope(input,action){
    if(!kinds.includes(input?.kind)||!id(input.sourceKeyId,128)||input.sourceKeyId===targetKeyId||(input.kind==='queue'?input.botId!=null:!bot(input.botId)))throw new TypeError('Invalid notification rotation scope');
    const c={applicationId,kind:input.kind,botId:input.botId??null,sourceKeyId:input.sourceKeyId,targetKeyId};
    if(await authorize({...c,action,context:input.context})!==true)throw new Error('Notification rotation forbidden');return c;
  }
  return {
    async countRemaining(input){return store.countRemaining(await scope(input,'rotation_count'));},
    async runBatch(input){
      const limit=input?.limit??20;if(!Number.isInteger(limit)||limit<1||limit>50)throw new TypeError('Invalid rotation limit');
      const c=await scope(input,'rotation_run');let rotated=0;
      for(;rotated<limit;rotated++){
        if(await authorize({...c,action:'rotation_run',context:input.context})!==true)throw new Error('Notification rotation forbidden');
        const ok=await store.rotateOne(c,row=>{
          if(!hex(row?.recordId)||row.envelope?.keyId!==c.sourceKeyId||(c.kind!=='queue'&&(!id(row.subjectId)||row.botId!==c.botId)))throw new Error('Invalid rotation row');
          const context=c.kind==='queue'?{applicationId,ownerId:'notification-queue',objectId:row.recordId}:{applicationId,ownerId:row.subjectId,objectId:c.kind.split('_')[0]+':'+c.botId+':'+row.recordId};
          const r=rotateEnvelope(row.envelope,{keyProvider,context});
          if(!r.rotated||r.envelope.keyId!==targetKeyId)throw new Error('Rotation target changed');
          return r.envelope;
        });
        if(ok===false)break;if(ok!==true)throw new Error('Invalid rotation result');
      }
      return {rotated,remaining:await store.countRemaining(c)};
    }
  };
}
