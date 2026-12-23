import {randomUUID} from 'node:crypto';
import {hashPassword,sessionTokenDigest} from './index.js';
import {evaluateRegistration} from './registration-policy.js';

const MAX_NAME_BYTES=160;
function identifier(value) {
  if(typeof value !== 'string' || value.length<1 || value.length>256 || /[^\x21-\x7e]/.test(value)) throw new TypeError('Invalid application ID');
  return value;
}
function loginName(value) {
  if(typeof value !== 'string' || value.length<3 || value.length>64 || /[^a-zA-Z0-9._-]/.test(value)) throw new TypeError('Invalid login');
  return value.toLowerCase();
}
function passwordValue(value,minPasswordLength) {
  if(typeof value !== 'string' || Buffer.byteLength(value)<minPasswordLength || Buffer.byteLength(value)>1024 || [...value].length<minPasswordLength || Buffer.from(value).toString('utf8')!==value) throw new TypeError('Invalid password');
  return value;
}
function displayName(value,required) {
  if(value===undefined || value===null) {
    if(required) throw new TypeError('Display name required');
    return null;
  }
  if(typeof value !== 'string' || Buffer.byteLength(value)>MAX_NAME_BYTES || /[\x00-\x1f\x7f]/.test(value) || Buffer.from(value).toString('utf8')!==value) throw new TypeError('Invalid display name');
  const name=value.replace(/^ +| +$/g,'');
  if(!name && required) throw new TypeError('Display name required');
  return name || null;
}
// Store must atomically enforce login uniqueness and consume a valid invitation
// when invitationDigest is present. No application may trust browser-supplied context.
export function createAccountRegistration({store,applicationId,policy,displayNameRequired=false,minPasswordLength=15}) {
  const app=identifier(applicationId);
  if(!Number.isInteger(minPasswordLength)||minPasswordLength<8||minPasswordLength>1024) throw new TypeError('Invalid password minimum');
  if(!store || typeof store.create !== 'function' || typeof displayNameRequired !== 'boolean') throw new TypeError('Invalid registration configuration');
  const config={mode:policy?.mode,allowAdminCreation:policy?.allowAdminCreation};
  return {
    async register(input,context) {
      if(!input || typeof input !== 'object') throw new TypeError('Invalid registration input');
      let invitationDigest=null;
      if(context?.channel==='self' && config.mode==='invitation') {
        try { invitationDigest=sessionTokenDigest(input.invitationToken); } catch { return {created:false,reason:'denied'}; }
      }
      const decision=evaluateRegistration(config,{channel:context?.channel,administratorAuthorized:context?.administratorAuthorized,invitationVerified:invitationDigest!==null});
      if(!decision.allowed) return {created:false,reason:'denied'};
      const login=loginName(input.login);
      const name=displayName(input.displayName,displayNameRequired);
      const passwordHash=await hashPassword(passwordValue(input.password,minPasswordLength));
      const record={applicationId:app,subjectId:randomUUID(),login,displayName:name,passwordHash,status:'pending'};
      // create is the final authorization boundary for invitations and uniqueness.
      const created=await store.create(record,{invitationDigest});
      if(created===false) return {created:false,reason:'denied'};
      if(created!==true) throw new Error('Invalid store result');
      return {created:true,account:{subjectId:record.subjectId,login,displayName:name,status:record.status}};
    }
  };
}
