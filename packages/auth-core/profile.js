import {createHmac,randomUUID} from 'node:crypto';
import {encryptBytes,decryptBytes} from '@nikitiniu5-21/security-core';

const channels=new Set(['email','phone','telegram','max']);
const fields=new Set(['firstName','lastName','middleName','birthDate']);
const id=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[^\x21-\x7e]/.test(v);
function dateValue(v){
  if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))throw new TypeError('Invalid birth date');
  const d=new Date(v+'T00:00:00.000Z');
  if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==v||d.getTime()>Date.now())throw new TypeError('Invalid birth date');
  return v;
}
function profileValue(input,allowed,required){
  if(!input||typeof input!=='object'||Array.isArray(input))throw new TypeError('Invalid profile');
  const out={};
  for(const [k,v] of Object.entries(input)){
    if(!allowed.has(k))throw new TypeError('Profile field not enabled');
    if(v===null||v===''){out[k]=null;continue;}
    if(k==='birthDate'){out[k]=dateValue(v);continue;}
    if(typeof v!=='string'||Buffer.byteLength(v)>200||/[\x00-\x1f\x7f]/.test(v)||Buffer.from(v).toString('utf8')!==v)throw new TypeError('Invalid profile field');
    const value=v.trim();
    if(value.length>100)throw new TypeError('Invalid profile field');
    out[k]=value||null;
  }
  for(const k of required)if(!out[k])throw new TypeError('Required profile field missing');
  return out;
}
function contactValue(channel,value){
  if(typeof value!=='string'||Buffer.byteLength(value)>256||/[\x00-\x1f\x7f]/.test(value))throw new TypeError('Invalid contact');
  const v=value.trim();
  if(!v)throw new TypeError('Invalid contact');
  if(channel==='email'){
    if(v.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v))throw new TypeError('Invalid email');
    return v.toLowerCase();
  }
  if(channel==='phone'){
    const compact=v.replace(/[ ()-]/g,'');
    if(!/^\+[1-9]\d{7,14}$/.test(compact))throw new TypeError('Phone must use E.164 format');
    return compact;
  }
  if(!/^[\p{L}\p{N}_.@+-]{2,256}$/u.test(v))throw new TypeError('Invalid messenger identifier');
  return v.toLowerCase();
}
export function createProfileService({store,applicationId,activeKeyId,getEncryptionKey,lookupKey,lookupTargetKey=null,allowedFields=['firstName','lastName','middleName','birthDate'],requiredFields=[]}){
  if(!id(applicationId)||!store||!['getProfile','putProfile','findContact','listContacts','putContact','markContactVerified','deleteContact'].every(k=>typeof store[k]==='function'))throw new TypeError('Invalid profile store');
  if(typeof activeKeyId!=='string'||!id(activeKeyId)||typeof getEncryptionKey!=='function'||!Buffer.isBuffer(lookupKey)||lookupKey.length<32)throw new TypeError('Invalid profile keys');
  if(lookupTargetKey!==null&&(!Buffer.isBuffer(lookupTargetKey)||lookupTargetKey.length<32||typeof store.findContactTransition!=='function'))throw new TypeError('Invalid contact lookup transition');
  const sourceKey=Buffer.from(lookupKey),targetKey=lookupTargetKey===null?null:Buffer.from(lookupTargetKey);
  const marker='contact-lookup-staging-v1\0'+applicationId;
  const tag=k=>createHmac('sha256',k).update(marker,'utf8').digest('hex');
  const transition=targetKey?{sourceTag:tag(sourceKey),targetTag:tag(targetKey)}:null;
  if(transition&&transition.sourceTag===transition.targetTag)throw new TypeError('Lookup keys must differ');
  const allowed=new Set(allowedFields),required=new Set(requiredFields);
  if([...allowed].some(x=>!fields.has(x))||[...required].some(x=>!allowed.has(x)))throw new TypeError('Invalid profile field policy');
  function key(keyId){const k=getEncryptionKey(keyId);if(!Buffer.isBuffer(k)||k.length!==32)throw new TypeError('Invalid encryption key');return k;}
  function seal(value,ownerId,objectId){return encryptBytes(Buffer.from(JSON.stringify(value),'utf8'),{key:key(activeKeyId),keyId:activeKeyId,context:{applicationId,ownerId,objectId}});}
  function open(envelope,ownerId,objectId){const bytes=decryptBytes(envelope,{key:key(envelope.keyId),keyId:envelope.keyId,context:{applicationId,ownerId,objectId}});return JSON.parse(bytes.toString('utf8'));}
  function digest(channel,value){return createHmac('sha256',sourceKey).update(applicationId+'\0'+channel+'\0'+value,'utf8').digest('hex');}
  function pair(channel,value){
    const lookupDigest=digest(channel,value);
    return transition?{...transition,lookupDigest,targetDigest:createHmac('sha256',targetKey).update(applicationId+'\0'+channel+'\0'+value,'utf8').digest('hex')}:{lookupDigest};
  }
  async function find(channel,value,verifiedOnly){
    const p=pair(channel,value);
    return transition?store.findContactTransition({applicationId,channel,...p,verifiedOnly}):store.findContact(applicationId,channel,p.lookupDigest,verifiedOnly,tag(sourceKey));
  }
  async function getProfile(subjectId){
    if(!id(subjectId))return null;
    const row=await store.getProfile(applicationId,subjectId);
    if(!row)return {};
    const value=open(row.envelope,subjectId,'profile');
    return profileValue(value,allowed,required);
  }
  return {
    getProfile,
    async saveProfile(subjectId,patch){
      if(!id(subjectId))throw new TypeError('Invalid account ID');
      const current=await getProfile(subjectId);
      const next=profileValue({...current,...patch},allowed,required);
      const updatedAt=Math.floor(Date.now()/1000);
      const ok=await store.putProfile({applicationId,subjectId,schemaVersion:1,envelope:seal(next,subjectId,'profile'),updatedAt});
      return {saved:ok};
    },
    async setContact(subjectId,channel,value,{isPrimary=false}={}){
      if(!id(subjectId)||!channels.has(channel)||typeof isPrimary!=='boolean')throw new TypeError('Invalid contact request');
      const normalized=contactValue(channel,value),p=pair(channel,normalized),lookupDigest=p.lookupDigest;
      const existing=await find(channel,normalized,false);
      if(existing&&existing.subjectId!==subjectId)return {saved:false};
      const contactId=existing?.contactId??randomUUID(),now=Math.floor(Date.now()/1000);
      const envelope=seal({value:normalized},subjectId,contactId);
      const ok=await store.putContact({applicationId,contactId,subjectId,channel,lookupDigest,lookupKeyTag:tag(sourceKey),...(transition?{lookupTransition:p}:{}),envelope,isPrimary,verifiedAt:existing?.verifiedAt??null,createdAt:existing?.createdAt??now,updatedAt:now});
      return {saved:ok,contactId:ok?contactId:undefined};
    },
    async listContacts(subjectId){
      if(!id(subjectId))return [];
      const rows=await store.listContacts(applicationId,subjectId);
      return rows.map(r=>({contactId:r.contactId,channel:r.channel,value:open(r.envelope,subjectId,r.contactId).value,isPrimary:r.isPrimary,verifiedAt:r.verifiedAt}));
    },
    async getVerifiedContact(channel,value){
      if(!channels.has(channel))return null;
      const normalized=contactValue(channel,value);
      const row=await find(channel,normalized,true);
      if(!row||row.verifiedAt==null||row.channel!==channel)return null;
      const payload=open(row.envelope,row.subjectId,row.contactId);
      if(payload.value!==normalized)return null;
      return {subjectId:row.subjectId,contactId:row.contactId,channel,value:payload.value};
    },
    async findVerifiedContact(channel,value){
      if(!channels.has(channel))return null;
      const normalized=contactValue(channel,value);
      const row=await find(channel,normalized,true);
      if(!row||row.verifiedAt==null||row.channel!==channel)return null;
      if(open(row.envelope,row.subjectId,row.contactId).value!==normalized)return null;
      return {subjectId:row.subjectId,contactId:row.contactId};
    },
    async markContactVerified(subjectId,contactId,context){
      if(!id(subjectId)||!id(contactId)||context?.verificationAuthorized!==true)return false;
      return store.markContactVerified(applicationId,subjectId,contactId,Math.floor(Date.now()/1000));
    },
    async deleteContact(subjectId,contactId){
      if(!id(subjectId)||!id(contactId))return false;
      return store.deleteContact(applicationId,subjectId,contactId);
    }
  };
}
