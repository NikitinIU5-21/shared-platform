import {encryptBytes,decryptBytes} from '../security-core/index.js';
const id=v=>typeof v==='string'&&v.length>=1&&v.length<=128&&!/[^\x21-\x7e]/.test(v);
const validText=v=>typeof v==='string'&&v.trim().length>0&&Buffer.byteLength(v)<=4096&&Buffer.from(v).toString('utf8')===v;
export function createTaskCodec({applicationId,keyProvider,authorize}){
 if(!id(applicationId)||typeof keyProvider?.getKey!=='function'||typeof authorize!=='function')throw Error('Invalid CRM task codec configuration');
 async function scope(r,action){
  if(r.applicationId!==applicationId||!['workspaceId','contactId','taskId','actorId'].every(k=>id(r[k])))throw Error('Invalid CRM task scope');
  if(await authorize({...r,action})!==true)throw Error('CRM task denied');
  return {applicationId,ownerId:r.workspaceId,objectId:'task:'+r.taskId};
 }
 async function keyFor(keyId,context,work){
  if(!id(keyId))throw Error('Invalid CRM key ID');
  const source=await keyProvider.getKey(keyId,{applicationId,workspaceId:context.ownerId,purpose:'crm.task'});
  if(!Buffer.isBuffer(source)||source.length!==32)throw Error('Invalid CRM key');
  const key=Buffer.from(source);try{return work(key)}finally{key.fill(0)}
 }
 return Object.freeze({
 async seal(r,value,keyId){
  const context=await scope(r,'task.write');
  if(!validText(value))throw Error('Invalid CRM task content');
  const bytes=Buffer.from(JSON.stringify([r.contactId,value]));
  try{return await keyFor(keyId,context,key=>encryptBytes(bytes,{key,keyId,context}))}finally{bytes.fill(0)}
 },
 async open(r,envelope){
  const context=await scope(r,'task.read');
  if(typeof envelope?.data!=='string'||envelope.data.length>35000)throw Error('Invalid CRM task envelope');
  return keyFor(envelope.keyId,context,key=>{
   const bytes=decryptBytes(envelope,{key,keyId:envelope.keyId,context});
   try{const p=JSON.parse(bytes.toString('utf8'));if(!Array.isArray(p)||p.length!==2||p[0]!==r.contactId||!validText(p[1]))throw Error('Invalid CRM task binding');return p[1]}finally{bytes.fill(0)}
  });
 }
 });
}
