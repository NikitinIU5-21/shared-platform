import {createHash} from 'node:crypto';
const id=v=>{if(typeof v!=='string'||!v.length||v.length>128||/[^\x21-\x7e]/.test(v))throw Error('Invalid CRM reminder identifier');return v};
export function createTaskReminderDispatcher({applicationId,queue,store,resolveRecipient,authorize}){
 const app=id(applicationId);
 if(typeof queue?.enqueue!=='function'||typeof store?.withDueReminder!=='function'||typeof resolveRecipient!=='function'||typeof authorize!=='function')throw Error('Invalid CRM reminder dependencies');
 return Object.freeze({async runOnce(workspaceId){
  const scope={applicationId:app,workspaceId:id(workspaceId)};
  if(await authorize({...scope,action:'task.reminder.dispatch'})!==true)throw Error('CRM reminder denied');
  return store.withDueReminder(scope,async row=>{
   if(row.applicationId!==app||row.workspaceId!==scope.workspaceId||row.state!=='pending'||!Number.isSafeInteger(row.taskRevision)||row.taskRevision<1)throw Error('Invalid CRM reminder scope');
   const target=Object.freeze({...scope,taskId:id(row.taskId),assigneeId:id(row.assigneeId),taskRevision:row.taskRevision});
   if(await authorize({...target,action:'task.reminder.dispatch'})!==true)throw Error('CRM reminder denied');
   const recipient=await resolveRecipient(target);
   if(!recipient||recipient.verified!==true||recipient.applicationId!==app||recipient.workspaceId!==scope.workspaceId||recipient.assigneeId!==target.assigneeId)throw Error('CRM reminder recipient unavailable');
   const idempotencyKey='crm-task:'+createHash('sha256').update(JSON.stringify([app,scope.workspaceId,target.taskId,target.taskRevision])).digest('hex');
   await queue.enqueue({idempotencyKey,ownerId:id(recipient.ownerId),message:{channel:recipient.channel,destination:recipient.destination,kind:'reminder',subject:'Напоминание о задаче',body:'У вас есть задача. Откройте приложение, чтобы посмотреть подробности.'}});
   return true;
  });
 }});
}
// Store contract: lock active contact, task, staff and pending ledger in consistent
// order, verify current revision and due time using DB clock, mark queued only
// after callback succeeds. Queue must use separate connection/transaction.
// Retry uses same idempotency key; retention must cover retry horizon.
// Already queued notifications cannot be recalled by this bridge.
