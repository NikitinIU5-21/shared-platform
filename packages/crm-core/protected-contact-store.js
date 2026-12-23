// Requires a backing store with sufficient capacity for versioned envelopes.
export function createProtectedContactStore({store,codec}){
 if(!['create','get','update','list'].every(k=>typeof store?.[k]==='function')||typeof codec?.seal!=='function'||typeof codec?.open!=='function')throw new TypeError('Invalid protected contact store dependencies');
 async function decode(s,row){
  if(row===null)return null;
  if(!row||row.applicationId!==s.applicationId||row.workspaceId!==s.workspaceId)throw new Error('CRM contact scope mismatch');
  return {...row,displayName:await codec.open(s,row.id,row.displayName)};
 }
 return Object.freeze({
 async create(s,row){return decode(s,await store.create(s,{...row,displayName:await codec.seal(s,row.id,row.displayName)}));},
 async get(s,id){const row=await store.get(s,id);if(row&&row.id!==id)throw new Error('CRM contact mismatch');return decode(s,row);},
 async update(s,id,revision,patch){
  const next={...patch};
  if(Object.hasOwn(next,'displayName'))next.displayName=await codec.seal(s,id,next.displayName);
  const row=await store.update(s,id,revision,next);
  if(row?.id!==id)throw new Error('CRM contact mismatch');
  return decode(s,row);
 },
 async list(s,options){const page=await store.list(s,options);return {...page,entries:await Promise.all(page.entries.map(row=>decode(s,row)))};}
 });
}
