const validId=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[^\x21-\x7e]/.test(v);
function validSubject(v){return typeof v==='string'&&v.length>=1&&v.length<=256&&!/[\x00-\x20\x7f]/.test(v);}
export function createExternalIdentityService({store,applicationId,providers}){
  if(!validId(applicationId)||!store||!['find','link','unlink'].every(k=>typeof store[k]==='function')||
    !Array.isArray(providers)||!providers.length||!providers.every(validId))throw new TypeError('Invalid external identity configuration');
  const enabled=new Set(providers);
  function provider(value){return typeof value==='string'&&enabled.has(value)?value:null;}
  function authorized(context){
    return validId(context?.authenticatedSubjectId)&&context?.sessionVerified===true&&
      context?.reauthenticated===true&&context?.confirmed===true;
  }
  return {
    async resolve(providerName,providerSubject){
      const p=provider(providerName);
      if(!p||!validSubject(providerSubject))return null;
      const record=await store.find(applicationId,p,providerSubject);
      if(!record||record.applicationId!==applicationId||record.provider!==p||
        record.providerSubject!==providerSubject||!validId(record.subjectId)||record.accountStatus!=='active')return null;
      return {subjectId:record.subjectId};
    },
    async link(providerName,providerSubject,context){
      const p=provider(providerName);
      if(!p||!validSubject(providerSubject)||!authorized(context))return {linked:false};
      const ok=await store.link({applicationId,provider:p,providerSubject,subjectId:context.authenticatedSubjectId});
      if(typeof ok!=='boolean')throw new Error('Invalid identity store result');
      return {linked:ok};
    },
    async unlink(providerName,providerSubject,context){
      const p=provider(providerName);
      if(!p||!validSubject(providerSubject)||!authorized(context))return {unlinked:false};
      const ok=await store.unlink({applicationId,provider:p,providerSubject,subjectId:context.authenticatedSubjectId});
      if(typeof ok!=='boolean')throw new Error('Invalid identity store result');
      return {unlinked:ok};
    }
  };
}
