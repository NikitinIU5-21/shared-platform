import {decryptBytes} from '@nikitiniu5-21/security-core';
const id=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[^\x21-\x7e]/.test(v);
const fields=['firstName','lastName','middleName','birthDate'];
export function createPersonalDataExport({applicationId,store,getEncryptionKey,authorize}){
  if(!id(applicationId)||typeof store?.exportPersonalSnapshot!=='function'||typeof getEncryptionKey!=='function'||typeof authorize!=='function')throw new TypeError('Invalid personal export configuration');
  function open(envelope,subjectId,objectId){
    const keyId=envelope?.keyId;if(!id(keyId))throw new Error('Invalid export envelope');
    const key=getEncryptionKey(keyId);if(!Buffer.isBuffer(key)||key.length!==32)throw new Error('Missing export key');
    const value=JSON.parse(decryptBytes(envelope,{key,keyId,context:{applicationId,ownerId:subjectId,objectId}}).toString('utf8'));
    if(objectId==='profile'&&Array.isArray(value)&&value.length===0)return {};
    if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Invalid export payload');
    return value;
  }
  return {async exportAuth({subjectId,context}){
    if(!id(subjectId))throw new TypeError('Invalid export subject');
    if(await authorize({applicationId,subjectId,action:'export_personal_data',context})!==true)throw new Error('Personal export forbidden');
    const r=await store.exportPersonalSnapshot({applicationId,subjectId});if(r===null)return null;
    if(r?.account?.subjectId!==subjectId||!Array.isArray(r.contacts)||!Object.hasOwn(r,'profileRecord'))throw new Error('Invalid export snapshot');
    let profile=null;
    if(r.profileRecord!==null){
      if(r.profileRecord.schemaVersion!==1)throw new Error('Unsupported profile schema');
      const raw=open(r.profileRecord.envelope,subjectId,'profile');
      if(Object.keys(raw).some(k=>!fields.includes(k)))throw new Error('Unsupported profile field');
      profile={};for(const k of fields)if(Object.hasOwn(raw,k)){if(raw[k]!==null&&typeof raw[k]!=='string')throw new Error('Invalid profile field');profile[k]=raw[k];}
    }
    const contacts=r.contacts.map(c=>{
      if(!id(c.contactId)||!['email','phone','telegram','max'].includes(c.channel))throw new Error('Invalid contact record');
      const raw=open(c.envelope,subjectId,c.contactId);if(typeof raw.value!=='string')throw new Error('Invalid contact value');
      return {contactId:c.contactId,channel:c.channel,value:raw.value,isPrimary:c.isPrimary,verifiedAt:c.verifiedAt,createdAt:c.createdAt,updatedAt:c.updatedAt};
    });
    const a=r.account;
    return {schemaVersion:1,scope:'auth_personal_data',account:{subjectId:a.subjectId,login:a.login,displayName:a.displayName,status:a.status,createdAt:a.createdAt,updatedAt:a.updatedAt},profile,contacts,providers:r.providers.map(p=>({provider:p.provider,createdAt:p.createdAt})),consents:r.consents.map(c=>({purpose:c.purpose,documentVersion:c.documentVersion,acceptedAt:c.acceptedAt,withdrawnAt:c.withdrawnAt}))};
  }};
}
