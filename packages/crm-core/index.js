import {createProtectedContactStore} from './protected-contact-store.js';
import { randomUUID } from 'node:crypto';
const id = v => { if(typeof v !== 'string' || !v.length || v.length>128 || /[^\x21-\x7e]/.test(v)) throw new TypeError('Invalid identifier'); return v; };
const name = v => {if(typeof v !== 'string' || !v.trim() || v.length>200) throw new TypeError('Invalid display name'); return v.trim();};
export function createContactService({applicationId,store,authorize,displayNameCodec,writeBarrier}) {
 if(displayNameCodec!==undefined)store=createProtectedContactStore({store,codec:displayNameCodec});
 id(applicationId);
 if(typeof authorize!=='function' || !store || ['create','get','update','list'].some(k=>typeof store[k]!=='function')) throw new TypeError('Missing adapter');
 if(writeBarrier!==undefined&&typeof writeBarrier?.withShared!=='function')throw new TypeError('Invalid CRM write barrier');
 const write=(s,work)=>writeBarrier?writeBarrier.withShared({applicationId:s.applicationId,workspaceId:s.workspaceId},work):work();
 async function scope(ctx,action,contactId){
  const s={applicationId,workspaceId:id(ctx.workspaceId),actorId:id(ctx.actorId)};
  if(await authorize({...s,action,contactId})!==true) throw new Error('CRM access denied');
  return s;
 }
 return {
 async create(ctx,input){const s=await scope(ctx,'contact.create');const now=new Date().toISOString();return write(s,()=>store.create(s,{id:randomUUID(),displayName:name(input.displayName),status:'active',revision:1,createdAt:now,updatedAt:now}));},
 async get(ctx,contactId){id(contactId);return store.get(await scope(ctx,'contact.read',contactId),contactId);},
 async update(ctx,contactId,revision,input){id(contactId);if(!Number.isSafeInteger(revision)||revision<1)throw new TypeError('Invalid revision');const s=await scope(ctx,'contact.update',contactId);return write(s,()=>store.update(s,contactId,revision,{displayName:name(input.displayName),updatedAt:new Date().toISOString()}));},
 async archive(ctx,contactId,revision){id(contactId);if(!Number.isSafeInteger(revision)||revision<1)throw new TypeError('Invalid revision');const s=await scope(ctx,'contact.archive',contactId);return write(s,()=>store.update(s,contactId,revision,{status:'archived',updatedAt:new Date().toISOString()}));},
 async list(ctx,{after=null,limit=50}={}){if(after!==null)id(after);if(!Number.isInteger(limit)||limit<1||limit>100)throw new TypeError('Invalid limit');return store.list(await scope(ctx,'contact.list'),{after,limit});}
 };
}
// Synthetic fixture only; no durable audit or persistence.
export function createMemoryContactStore(){
 const rows=new Map();
 const key=(s,c)=>JSON.stringify([s.applicationId,s.workspaceId,c]);
 return {
 async create(s,c){const k=key(s,c.id);if(rows.has(k))throw new Error('Duplicate contact');const row={...c,applicationId:s.applicationId,workspaceId:s.workspaceId};rows.set(k,row);return {...row};},
 async get(s,c){const row=rows.get(key(s,c));return row?{...row}:null;},
 async update(s,c,revision,patch){const k=key(s,c),row=rows.get(k);if(!row||row.revision!==revision||row.status==='archived')throw new Error('Contact conflict');const next={...row,...patch,revision:revision+1};rows.set(k,next);return {...next};},
 async list(s,{after,limit}){const page=[...rows.values()].filter(r=>r.applicationId===s.applicationId&&r.workspaceId===s.workspaceId&&(after===null||r.id>after)).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0).slice(0,limit+1);const done=page.length<=limit;const entries=page.slice(0,limit).map(r=>({...r}));return {entries,done,nextAfter:done?null:entries.at(-1).id};}
 };
}

export {createDisplayNameCodec} from './display-name-codec.js';
export {createProtectedContactStore};

// Runtime entry point: legacy plaintext access is reserved for explicit migration tooling.
export function createProductionContactService(options){
 if(typeof options?.displayNameCodec?.seal!=='function'||typeof options?.displayNameCodec?.open!=='function')throw new TypeError('CRM display name encryption required');
 if(typeof options?.writeBarrier?.withShared!=='function')throw new TypeError('CRM write barrier required');
 return createContactService(options);
}
