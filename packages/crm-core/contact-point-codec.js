import {encryptBytes,decryptBytes} from '../security-core/index.js';
const validId=v=>typeof v==='string'&&v.length>=1&&v.length<=128&&!/[^\x21-\x7e]/.test(v);
const kinds=new Set(['email','phone','telegram','max','other','displayName']);
export function createContactPointCodec({applicationId,keyProvider,authorize}){
 if(!validId(applicationId)||typeof authorize!=='function'||typeof keyProvider?.getKey!=='function')throw new TypeError('Invalid CRM codec configuration');
 async function scope(r,action){
  if(Object.hasOwn(r,'applicationId')&&r.applicationId!==applicationId)throw new Error('CRM application mismatch');
  if(!['workspaceId','contactId','pointId','actorId'].every(k=>validId(r[k]))||!kinds.has(r.kind))throw new TypeError('Invalid contact point scope');
  if(await authorize({applicationId,workspaceId:r.workspaceId,contactId:r.contactId,pointId:r.pointId,actorId:r.actorId,kind:r.kind,action})!==true)throw new Error('CRM access denied');
  return {applicationId,ownerId:r.workspaceId,objectId:'crm:'+r.pointId};
 }
 const binding=r=>[r.contactId,r.kind];
 async function withKey(keyId,work){
  if(!validId(keyId))throw new TypeError('Invalid key ID');
  const source=await keyProvider.getKey(keyId);
  if(!Buffer.isBuffer(source)||source.length!==32)throw new TypeError('Invalid CRM key');
  const key=Buffer.from(source);try{return work(key);}finally{key.fill(0);}
 }
 return {
 async seal(r,value,keyId){
  const context=await scope(r,'contactPoint.write');
  if(typeof value!=='string'||!value.trim()||Buffer.byteLength(value)>1024||Buffer.from(value).toString('utf8')!==value)throw new TypeError('Invalid contact point value');
  const bytes=Buffer.from(JSON.stringify([...binding(r),value]));
  try{return await withKey(keyId,key=>encryptBytes(bytes,{key,keyId,context}));}finally{bytes.fill(0);}
 },
 async open(r,envelope){
  const context=await scope(r,'contactPoint.read');
  if(typeof envelope?.data!=='string'||envelope.data.length>4096)throw new TypeError('Invalid contact point envelope');
  return withKey(envelope.keyId,key=>{
   const bytes=decryptBytes(envelope,{key,keyId:envelope.keyId,context});
   try{const parsed=JSON.parse(bytes.toString('utf8'));if(!Array.isArray(parsed)||parsed.length!==3||parsed[0]!==r.contactId||parsed[1]!==r.kind||typeof parsed[2]!=='string'||!parsed[2].trim()||Buffer.byteLength(parsed[2])>1024)throw new Error('Invalid contact point binding');return parsed[2];}finally{bytes.fill(0);}
  });
 }
 };
}
