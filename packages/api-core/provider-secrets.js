import {encryptBytes,decryptBytes} from '@nikitiniu5-21/security-core';
// Consumer owns encrypted envelope storage and trusted key resolution.
export function createProviderSecretCodec({applicationId,resolveKey}){
 if(typeof applicationId!=='string'||!applicationId||typeof resolveKey!=='function')throw new TypeError('Invalid secret configuration');
 function context(workspaceId,provider){if(typeof provider!=='string'||!/^[a-z][a-z0-9_-]{0,63}$/.test(provider))throw new TypeError('Invalid provider');return {applicationId,ownerId:workspaceId,objectId:'api-provider:'+provider};}
 return {
 async seal({workspaceId,provider,keyId,token}){if(typeof token!=='string'||!token.length||Buffer.byteLength(token)>16384)throw new TypeError('Invalid token');const c=context(workspaceId,provider);const bytes=Buffer.from(token);try{return encryptBytes(bytes,{key:await resolveKey(keyId),keyId,context:c});}catch{throw new Error('provider_secret_unavailable');}finally{bytes.fill(0);}},
 async open({workspaceId,provider,envelope}){let bytes;try{const c=context(workspaceId,provider);const keyId=envelope.keyId;bytes=decryptBytes(envelope,{key:await resolveKey(keyId),keyId,context:c});return bytes.toString('utf8');}catch{throw new Error('provider_secret_unavailable');}finally{bytes?.fill(0);}}
 };
}
