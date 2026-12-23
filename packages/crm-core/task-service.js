import {randomUUID} from 'node:crypto';
const id=v=>{if(typeof v!=='string'||!/^[\x21-\x7e]{1,128}$/.test(v)||/[\r\n]/.test(v))throw Error('Invalid CRM identifier');return v};
const time=v=>{if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v).toISOString()!==v)throw Error('Invalid CRM task time');return v};
const rev=v=>{if(!Number.isSafeInteger(v)||v<1||v>=Number.MAX_SAFE_INTEGER)throw Error('Invalid CRM task revision');return v};
export function createTaskService({applicationId,store,codec,authorize,activeKeyId}){
 const app=id(applicationId);
 if(!['insert','update','get'].every(k=>typeof store?.[k]==='function')||typeof codec?.seal!=='function'||typeof codec?.open!=='function'||typeof authorize!=='function'||typeof activeKeyId!=='function')throw Error('Invalid CRM task dependencies');
 async function scope(ctx,contactId,taskId,action){
  const s=Object.freeze({applicationId:app,workspaceId:id(ctx.workspaceId),actorId:id(ctx.actorId),contactId:id(contactId),taskId:id(taskId),action});
  if(await authorize(s)!==true)throw Error('CRM task denied');return s;
 }
 async function fields(s,input){
  const assigneeId=id(input.assigneeId),dueAt=time(input.dueAt),reminderAt=input.reminderAt==null?null:time(input.reminderAt);
  if(reminderAt!==null&&reminderAt>dueAt)throw Error('Invalid CRM reminder time');
  if(await authorize({...s,assigneeId,action:'task.assign'})!==true)throw Error('CRM task assignment denied');
  return {assigneeId,dueAt,reminderAt,envelope:await codec.seal(s,input.content,await activeKeyId(s))};
 }
 function view(s,row){
  for(const k of ['applicationId','workspaceId','contactId','taskId'])if(row[k]!==s[k])throw Error('Invalid CRM task row scope');
  const {envelope,...metadata}=row;return metadata;
 }
 async function finish(ctx,contactId,taskId,revision,status){
  const s=await scope(ctx,contactId,taskId,status==='completed'?'task.complete':'task.cancel');
  return view(s,await store.update(s,rev(revision),{status,updatedAt:new Date().toISOString()}));
 }
 return Object.freeze({
 async create(ctx,contactId,input){
  const s=await scope(ctx,contactId,randomUUID(),'task.create'),data=await fields(s,input),now=new Date().toISOString();
  const {action,...identity}=s;
  return view(s,await store.insert(s,{...identity,...data,status:'open',revision:1,createdAt:now,updatedAt:now}));
 },
 async update(ctx,contactId,taskId,revision,input){
  const s=await scope(ctx,contactId,taskId,'task.update'),expected=rev(revision),data=await fields(s,input);
  return view(s,await store.update(s,expected,{...data,status:'open',updatedAt:new Date().toISOString()}));
 },
 complete:(ctx,c,t,r)=>finish(ctx,c,t,r,'completed'),
 cancel:(ctx,c,t,r)=>finish(ctx,c,t,r,'cancelled'),
 async get(ctx,contactId,taskId){
  const s=await scope(ctx,contactId,taskId,'task.read'),row=await store.get(s);
  if(row===null)return null;
  return {...view(s,row),content:await codec.open(s,row.envelope)};
 }
 });
}
// Trusted adapters must enforce active contact and assignee on creation/update,
// open-state CAS on mutations, exact scope and atomic audit. No delivery side effects.
