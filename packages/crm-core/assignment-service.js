const id=v=>{if(typeof v!=='string'||!v.length||v.length>128||/[^\x21-\x7e]/.test(v))throw Error('Invalid CRM identifier');return v;};
// Adapter must check active contact and active workspace membership atomically,
// compare expected revision, and persist the assignment and audit together.
// null assignee removes responsibility; revision zero means no existing record.
export function createAssignmentService({applicationId,store,authorize}){
 const app=id(applicationId);
 if(typeof store?.setAssignment!=='function'||typeof authorize!=='function')throw Error('CRM assignment dependencies required');
 return Object.freeze({async set(ctx,contactId,assigneeId,expectedRevision){
  if(!Number.isSafeInteger(expectedRevision)||expectedRevision<0||expectedRevision>=Number.MAX_SAFE_INTEGER)throw Error('Invalid CRM assignment revision');
  const scope=Object.freeze({applicationId:app,workspaceId:id(ctx.workspaceId),actorId:id(ctx.actorId),contactId:id(contactId),assigneeId:assigneeId===null?null:id(assigneeId),expectedRevision,action:'contact.assign'});
  if(await authorize(scope)!==true)throw Error('CRM assignment denied');
  return store.setAssignment(scope);
 }});
}
