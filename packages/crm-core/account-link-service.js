const id=v=>{if(typeof v!=='string'||!v.length||v.length>128||/[^\x21-\x7e]/.test(v))throw Error('Invalid CRM identifier');return v;};
// Store must atomically validate active contact, consume verified evidence,
// enforce unique account/contact binding and append audit in one transaction.
export function createAccountLinkService({applicationId,store,authorize,verifyEvidence}){
 const app=id(applicationId);
 if(typeof store?.linkVerified!=='function'||typeof authorize!=='function'||typeof verifyEvidence!=='function')throw Error('CRM link dependencies required');
 return Object.freeze({async link(ctx,contactId,accountId,evidenceId){
  const scope=Object.freeze({applicationId:app,workspaceId:id(ctx.workspaceId),actorId:id(ctx.actorId),contactId:id(contactId),accountId:id(accountId),evidenceId:id(evidenceId),action:'contact.linkAccount'});
  if(await authorize(scope)!==true)throw Error('CRM account link denied');
  const evidence=await verifyEvidence(scope);
  if(!evidence||evidence.verified!==true||['applicationId','workspaceId','contactId','accountId','evidenceId','actorId'].some(k=>evidence[k]!==scope[k]))throw Error('CRM account link evidence rejected');
  if(await authorize(scope)!==true)throw Error('CRM account link denied');
  return store.linkVerified(scope);
 }});
}
