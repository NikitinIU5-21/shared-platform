import {randomUUID} from 'node:crypto';
const id=v=>{if(typeof v!=='string'||!v.length||v.length>128||/[^\x21-\x7e]/.test(v))throw Error('Invalid CRM identifier');return v};
const label=v=>{if(typeof v!=='string'||!v.trim()||[...v.trim()].length>100||/[\x00-\x1f\x7f]/.test(v)||Buffer.from(v).toString()!==v)throw Error('Invalid CRM tag label');return v.trim()};
const rev=v=>{if(!Number.isSafeInteger(v)||v<1||v>=Number.MAX_SAFE_INTEGER)throw Error('Invalid CRM revision');return v};
export function createTagService({applicationId,store,authorize}){
 const app=id(applicationId);
 if(typeof authorize!=='function'||!['insert','update','get','assign','remove'].every(k=>typeof store?.[k]==='function'))throw Error('Invalid CRM tag dependencies');
 async function scope(ctx,tagId,action,contactId){
  const s=Object.freeze({applicationId:app,workspaceId:id(ctx?.workspaceId),actorId:id(ctx?.actorId),tagId:id(tagId),action,...(contactId===undefined?{}:{contactId:id(contactId)})});
  if(await authorize(s)!==true)throw Error('CRM tag denied');return s;
 }
 const now=()=>new Date().toISOString();
 return Object.freeze({
 async create(ctx,input){const s=await scope(ctx,randomUUID(),'tag.create');const at=now();return store.insert(s,{label:label(input?.label),status:'active',revision:1,createdAt:at,updatedAt:at});},
 async get(ctx,tagId){return store.get(await scope(ctx,tagId,'tag.read'));},
 async update(ctx,tagId,revision,input){return store.update(await scope(ctx,tagId,'tag.update'),rev(revision),{label:label(input?.label),updatedAt:now()});},
 async archive(ctx,tagId,revision){return store.update(await scope(ctx,tagId,'tag.archive'),rev(revision),{status:'archived',updatedAt:now()});},
 async assign(ctx,contactId,tagId){return store.assign(await scope(ctx,tagId,'tag.assign',contactId),now());},
 async remove(ctx,contactId,tagId){return store.remove(await scope(ctx,tagId,'tag.remove',contactId),now());}
 });
}
// Store must enforce exact scope, active contact/tag on assignment, revision CAS,
// and atomic audit for mutations. Labels are non-sensitive categories only.
