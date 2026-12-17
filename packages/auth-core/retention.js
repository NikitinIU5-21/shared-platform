const id=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[^\x21-\x7e]/.test(v);
export const retentionKinds=Object.freeze(['sessions','password_resets','invitations','notification_history']);
export function createRetentionRunner({applicationId,store,retentionDays,authorize,canPrune}){
  if(!id(applicationId)||typeof store?.prune!=='function'||typeof authorize!=='function'||typeof canPrune!=='function'||!retentionDays||typeof retentionDays!=='object'||Array.isArray(retentionDays))throw new TypeError('Invalid retention configuration');
  const policy={};
  for(const [kind,days] of Object.entries(retentionDays)){
    if(!retentionKinds.includes(kind)||!Number.isInteger(days)||days<0||days>36500||(kind==='notification_history'&&days<1))throw new TypeError('Invalid retention policy');
    policy[kind]=days;
  }
  return {async runBatch({kind,limit=100,context}={}){
    if(!retentionKinds.includes(kind)||!Number.isInteger(limit)||limit<1||limit>1000)throw new TypeError('Invalid retention request');
    const scope={applicationId,kind,action:'retention_prune',context};
    if(await authorize(scope)!==true)throw new Error('Retention forbidden');
    if(!Object.hasOwn(policy,kind))return {status:'not_configured',removed:0};
    if(await canPrune({...scope,days:policy[kind]})!==true)return {status:'held',removed:0};
    const removed=await store.prune({applicationId,kind,days:policy[kind],limit});
    if(!Number.isInteger(removed)||removed<0||removed>limit)throw new Error('Invalid retention result');
    return {status:'pruned',removed};
  }};
}
