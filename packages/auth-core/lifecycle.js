import {randomBytes} from 'node:crypto';
const id=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[^\x21-\x7e]/.test(v);
const requestId=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export function createAccountLifecycle({applicationId,store,authorize,canErase}){
  if(!id(applicationId)||!store||!['exportMetadata','freeze','getRequest','erase'].every(k=>typeof store[k]==='function')||typeof authorize!=='function'||typeof canErase!=='function')throw new TypeError('Invalid lifecycle configuration');
  async function scope(subjectId,action,context){
    if(!id(subjectId))throw new TypeError('Invalid lifecycle subject');
    const target=Object.freeze({applicationId,subjectId});
    if(await authorize({...target,action,context})!==true)throw new Error('Account lifecycle forbidden');
    return target;
  }
  return {
    async exportMetadata({subjectId,context}){return store.exportMetadata(await scope(subjectId,'export',context));},
    async beginDeletion({subjectId,context}){
      const target=await scope(subjectId,'begin_deletion',context);
      return store.freeze({...target,requestId:randomBytes(32).toString('hex')});
    },
    async getDeletion({subjectId,context}){return store.getRequest(await scope(subjectId,'get_deletion',context));},
    async finalizeDeletion({subjectId,requestId:rid,context}){
      if(!requestId(rid))throw new TypeError('Invalid deletion request');
      const target=await scope(subjectId,'finalize_deletion',context);
      const current=await store.getRequest(target);
      if(!current||current.requestId!==rid||current.accountStatus!=='disabled')return {erased:false,reason:'request_not_found'};
      // Host gate must verify legal/retention obligations, quiescence and completed external cleanup.
      if(await canErase({...target,requestId:rid,context})!==true)return {erased:false,reason:'cleanup_or_retention_pending'};
      return (await store.erase({...target,requestId:rid}))===true?{erased:true}:{erased:false,reason:'request_changed_or_held'};
    }
  };
}
