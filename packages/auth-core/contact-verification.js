import {createHmac,randomBytes,randomInt} from 'node:crypto';
import {decryptBytes} from '@nikitiniu5-21/security-core';

const id=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[^\x21-\x7e]/.test(v);
const hex=v=>typeof v==='string'&&v.length===64&&!/[^a-f0-9]/.test(v);
const contact=v=>id(v)&&v.length===36;
const trusted=c=>c?.sessionVerified===true&&c?.reauthenticated===true&&id(c.subjectId);
export function createContactVerification({store,applicationId,codeKey,getEncryptionKey,deliver,enabledChannels=['email','phone']}){
  if(!id(applicationId)||!Buffer.isBuffer(codeKey)||codeKey.length!==32||
    typeof getEncryptionKey!=='function'||typeof deliver!=='function'||
    !store||typeof store.begin!=='function'||typeof store.confirm!=='function'||
    !Array.isArray(enabledChannels)||enabledChannels.some(c=>!['email','phone'].includes(c)))throw new TypeError('Invalid verification configuration');
  const channels=new Set(enabledChannels);
  function digest(subjectId,contactId,challengeId,code){
    return createHmac('sha256',codeKey).update(['contact-verification-v1',applicationId,subjectId,contactId,challengeId,code].join('\0')).digest('hex');
  }
  return {
    async issue(contactId,context){
      if(!trusted(context)||!contact(contactId))return {issued:false};
      const subjectId=context.subjectId,challengeId=randomBytes(32).toString('hex'),code=String(randomInt(100000000)).padStart(8,'0');
      const r=await store.begin({applicationId,subjectId,contactId,challengeId,codeDigest:digest(subjectId,contactId,challengeId,code),channels:[...channels]});
      if(!r)return {issued:false};
      try{
        const envelope=r.envelope,key=getEncryptionKey(envelope.keyId);
        const payload=JSON.parse(decryptBytes(envelope,{key,keyId:envelope.keyId,context:{applicationId,ownerId:subjectId,objectId:contactId}}).toString('utf8'));
        if(!channels.has(r.channel)||typeof payload.value!=='string'||!payload.value)throw Error('Invalid contact');
        if(await deliver({channel:r.channel,destination:payload.value,code,expiresAt:r.expiresAt})!==true)throw Error('Delivery rejected');
      }catch{throw new Error('Contact verification delivery failed');}
      return {issued:true,challengeId,expiresAt:r.expiresAt};
    },
    async confirm(input,context){
      if(!trusted(context)||!contact(input?.contactId)||!hex(input?.challengeId)||typeof input?.code!=='string'||input.code.length!==8||/[^0-9]/.test(input.code))return {verified:false};
      const {contactId,challengeId,code}=input,subjectId=context.subjectId;
      return {verified:await store.confirm({applicationId,subjectId,contactId,challengeId,codeDigest:digest(subjectId,contactId,challengeId,code),channels:[...channels]})===true};
    }
  };
}
