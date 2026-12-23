import {encryptBytes,decryptBytes} from '../security-core/index.js';
const id=v=>typeof v==='string'&&v.length>=1&&v.length<=128&&!/[^\x21-\x7e]/.test(v);
const kinds=new Set(['call','meeting','message','note']);
const validText=v=>typeof v==='string'&&v.trim().length>0&&Buffer.byteLength(v)<=4096&&Buffer.from(v).toString('utf8')===v;
export function createActivityCodec({applicationId,keyProvider,authorize}){
 if(!id(applicationId)||typeof keyProvider?.getKey!=='function'||typeof authorize!=='function')throw Error('Invalid CRM activity codec configuration');
 async function scope(r,action){
  if(r.applicationId!==applicationId||!['workspaceId','contactId','activityId','actorId'].every(k=>id(r[k]))||!kinds.has(r.kind))throw Error('Invalid CRM activity scope');
  if(await authorize({...r,action})!==true)throw Error('CRM activity denied');
  return {applicationId,ownerId:r.workspaceId,objectId:'activity:'+r.activityId};
 }
 async function keyFor(keyId,context,work){
  if(!id(keyId))throw Error('Invalid CRM key ID');
  const source=await keyProvider.getKey(keyId,{applicationId,workspaceId:context.ownerId,purpose:'crm.activity'});
  if(!Buffer.isBuffer(source)||source.length!==32)throw Error('Invalid CRM key');
  const key=Buffer.from(source);try{return work(key)}finally{key.fill(0)}
 }
 return Object.freeze({
 async seal(r,value,keyId){
  const context=await scope(r,'activity.write');
  if(!validText(value))throw Error('Invalid CRM activity content');
  const bytes=Buffer.from(JSON.stringify([r.contactId,r.kind,value]));
  try{return await keyFor(keyId,context,key=>encryptBytes(bytes,{key,keyId,context}))}finally{bytes.fill(0)}
 },
 async open(r,envelope){
  const context=await scope(r,'activity.read');
  if(typeof envelope?.data!=='string'||envelope.data.length>35000)throw Error('Invalid CRM activity envelope');
  return keyFor(envelope.keyId,context,key=>{
   const bytes=decryptBytes(envelope,{key,keyId:envelope.keyId,context});
   try{const p=JSON.parse(bytes.toString('utf8'));if(!Array.isArray(p)||p.length!==3||p[0]!==r.contactId||p[1]!==r.kind||!validText(p[2]))throw Error('Invalid CRM activity binding');return p[2]}finally{bytes.fill(0)}
  });
 }
 });
}
