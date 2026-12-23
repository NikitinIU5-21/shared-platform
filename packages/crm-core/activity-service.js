import {randomUUID} from 'node:crypto';
const id=v=>{if(typeof v!=='string'||!v.length||v.length>128||/[^\x21-\x7e]/.test(v))throw Error('Invalid CRM identifier');return v};
const kind=v=>{if(!['call','meeting','message','note'].includes(v))throw Error('Invalid CRM activity kind');return v};
export function createActivityService({applicationId,store,codec,authorize,activeKeyId}){
 const app=id(applicationId);
 if(typeof store?.insert!=='function'||typeof store?.get!=='function'||typeof codec?.seal!=='function'||typeof codec?.open!=='function'||typeof authorize!=='function'||typeof activeKeyId!=='function')throw Error('Invalid CRM activity dependencies');
 async function scope(ctx,contactId,activityId,k,action){
  const s=Object.freeze({applicationId:app,workspaceId:id(ctx.workspaceId),actorId:id(ctx.actorId),contactId:id(contactId),activityId:id(activityId),kind:kind(k),action});
  if(await authorize(s)!==true)throw Error('CRM activity denied');return s;
 }
 return Object.freeze({
 async record(ctx,contactId,input){
  const s=await scope(ctx,contactId,randomUUID(),input.kind,'activity.create');
  const recordedAt=new Date().toISOString();
  const occurredAt=input.occurredAt??recordedAt;
  if(typeof occurredAt!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(occurredAt)||!Number.isFinite(Date.parse(occurredAt))||new Date(occurredAt).toISOString()!==occurredAt||occurredAt>recordedAt)throw Error('Invalid CRM activity time');
  const envelope=await codec.seal(s,input.content,await activeKeyId(s));
  const row={applicationId:app,workspaceId:s.workspaceId,contactId:s.contactId,activityId:s.activityId,actorId:s.actorId,kind:s.kind,occurredAt,recordedAt};
  await store.insert(s,{...row,envelope});
  return row;
 },
 async get(ctx,contactId,activityId,k){
  const s=await scope(ctx,contactId,activityId,k,'activity.read');
  const row=await store.get(s);if(row===null)return null;
  for(const field of ['applicationId','workspaceId','contactId','activityId','kind'])if(row[field]!==s[field])throw Error('Invalid CRM activity row scope');
  return {applicationId:app,workspaceId:s.workspaceId,contactId:s.contactId,activityId:s.activityId,actorId:row.actorId,kind:s.kind,occurredAt:row.occurredAt,recordedAt:row.recordedAt,content:await codec.open(s,row.envelope)};
 }
 });
}
// Trusted store must enforce active parent, exact scope and insert-only history.
