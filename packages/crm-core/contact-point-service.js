import {randomUUID} from 'node:crypto';
const id=v=>{if(typeof v!=='string'||!v.length||v.length>128||/[^\x21-\x7e]/.test(v))throw new TypeError('Invalid identifier');return v;};
const kinds=new Set(['email','phone','telegram','max','other','displayName']);
export function createContactPointService({applicationId,store,codec,authorize,activeKeyId}){
 id(applicationId);
 if(typeof authorize!=='function'||typeof activeKeyId!=='function')throw new TypeError('Invalid configuration');
 async function scope(ctx,contactId,pointId,kind,action){
  const s={applicationId,workspaceId:id(ctx.workspaceId),actorId:id(ctx.actorId),contactId:id(contactId),pointId:id(pointId),kind};
  if(!kinds.has(kind))throw new TypeError('Invalid kind');
  if(await authorize({...s,action})!==true)throw new Error('CRM access denied');
  return s;
 }
 function view(row,value){return {pointId:row.pointId,contactId:row.contactId,kind:row.kind,revision:row.revision,verificationState:row.verificationState,value};}
 return {
 async create(ctx,contactId,kind,value){
  const s=await scope(ctx,contactId,randomUUID(),kind,'contactPoint.create');
  const envelope=await codec.seal(s,value,await activeKeyId(s));
  const now=new Date().toISOString();
  const row=await store.insert(s,{pointId:s.pointId,contactId:s.contactId,kind,envelope,revision:1,verificationState:'unverified',createdAt:now,updatedAt:now});
  return view(row,value);
 },
 async get(ctx,contactId,pointId,kind){
  const s=await scope(ctx,contactId,pointId,kind,'contactPoint.read');
  const row=await store.get(s);
  if(!row)return null;
  if(row.contactId!==s.contactId||row.pointId!==s.pointId||row.kind!==s.kind)throw new Error('Contact point scope mismatch');
  return view(row,await codec.open(s,row.envelope));
 },
 async update(ctx,contactId,pointId,kind,revision,value){
  if(!Number.isSafeInteger(revision)||revision<1||revision===Number.MAX_SAFE_INTEGER)throw new TypeError('Invalid revision');
  const s=await scope(ctx,contactId,pointId,kind,'contactPoint.update');
  const envelope=await codec.seal(s,value,await activeKeyId(s));
  const row=await store.update(s,revision,{envelope,verificationState:'unverified',updatedAt:new Date().toISOString()});
  return view(row,value);
 }
 };
}
// Store contract: insert/update must check active parent, exact scope and revision,
// and commit mutation plus audit in one transaction. Never accept plaintext.
