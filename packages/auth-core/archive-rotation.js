import {rotateEnvelope} from '@nikitiniu5-21/security-core/rotation';
const id=(v,max=256)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const kinds=['archives','stream_seals','stream_chunks'];
export function createArchiveRotation({applicationId,store,keyProvider,authorize}){
  if(!id(applicationId)||typeof store?.rotateOne!=='function'||typeof store?.countRemaining!=='function'||typeof keyProvider?.getKey!=='function'||typeof keyProvider?.getActiveKey!=='function'||!id(keyProvider.activeKeyId,128)||typeof authorize!=='function')throw new TypeError('Invalid archive rotation configuration');
  const targetKeyId=keyProvider.activeKeyId;
  async function scope(input,action){
    if(!kinds.includes(input?.kind)||!id(input.sourceKeyId,128)||input.sourceKeyId===targetKeyId)throw new TypeError('Invalid archive rotation scope');
    const c={applicationId,kind:input.kind,sourceKeyId:input.sourceKeyId,targetKeyId};
    if(await authorize({...c,action,context:input.context})!==true)throw new Error('Archive rotation forbidden');return c;
  }
  return {
    async countRemaining(input){return store.countRemaining(await scope(input,'rotation_count'));},
    async runBatch(input){
      const limit=input?.limit??5;if(!Number.isInteger(limit)||limit<1||limit>20)throw new TypeError('Invalid archive rotation limit');
      const c=await scope(input,'rotation_run');let rotated=0;
      for(;rotated<limit;rotated++){
        if(await authorize({...c,action:'rotation_run',context:input.context})!==true)throw new Error('Archive rotation forbidden');
        const ok=await store.rotateOne(c,row=>{
          if(!id(row?.subjectId)||!hex(row.archiveId)||row.envelope?.keyId!==c.sourceKeyId||(c.kind==='stream_chunks'&&(!Number.isInteger(row.index)||row.index<0||row.index>255)))throw new Error('Invalid archive rotation row');
          const objectId=c.kind==='archives'?'export:'+row.archiveId:'stream-export:'+row.archiveId+':'+(c.kind==='stream_seals'?'seal':'chunk:'+row.index);
          const r=rotateEnvelope(row.envelope,{keyProvider,context:{applicationId,ownerId:row.subjectId,objectId}});
          if(!r.rotated||r.envelope.keyId!==targetKeyId)throw new Error('Rotation target changed');
          return r.envelope;
        });
        if(ok===false)break;if(ok!==true)throw new Error('Invalid rotation result');
      }
      return {rotated,remaining:await store.countRemaining(c)};
    }
  };
}
