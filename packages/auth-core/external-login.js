const AUTH_HOSTS=Object.freeze({yandex:'oauth.yandex.ru',vk:'id.vk.ru',google:'accounts.google.com',apple:'appleid.apple.com'});
const validId=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[\x00-\x20\x7f]/.test(v);
const validToken=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function safeAuthorizationUrl(value,provider){
  let u;try{u=new URL(value);}catch{throw new Error('External provider returned an unsafe authorization URL');}
  if(u.protocol!=='https:'||u.hostname!==AUTH_HOSTS[provider]||u.username||u.password||u.hash||(u.port&&u.port!=='443'))
    throw new Error('External provider returned an unsafe authorization URL');
  return u.toString();
}
export function createExternalLoginService({oauthAttempts,identities,sessions,providers}={}){
  if(!oauthAttempts||typeof oauthAttempts.begin!=='function'||typeof oauthAttempts.consume!=='function'||
    !identities||typeof identities.resolve!=='function'||!sessions||typeof sessions.issueForExternalIdentity!=='function'||
    !providers||typeof providers!=='object'||Array.isArray(providers)||!Object.keys(providers).length)
    throw new TypeError('Invalid external login configuration');
  const adapters=new Map(Object.entries(providers));
  for(const [name,adapter] of adapters){
    if(!Object.hasOwn(AUTH_HOSTS,name)||!adapter||typeof adapter.authorizationUrl!=='function'||
      typeof adapter.authenticateResponse!=='function')throw new TypeError('Invalid external login provider');
  }
  return Object.freeze({
    async begin(provider,browserBinding){
      const adapter=adapters.get(provider);
      if(!adapter||typeof browserBinding!=='string')return {started:false};
      const attempt=await oauthAttempts.begin(provider,browserBinding);
      const authorizationUrl=safeAuthorizationUrl(adapter.authorizationUrl(attempt),provider);
      if(typeof attempt.state!=='string'||!Number.isSafeInteger(attempt.expiresAt))throw new Error('Invalid OAuth attempt result');
      return {started:true,authorizationUrl,state:attempt.state,expiresAt:attempt.expiresAt};
    },
    async complete(provider,response,browserBinding){
      const adapter=adapters.get(provider);
      if(!adapter||!response||typeof response!=='object'||Array.isArray(response)||typeof browserBinding!=='string')
        return {authenticated:false,reason:'invalid_oauth_attempt'};
      const attempt=await oauthAttempts.consume(provider,response.state,browserBinding);
      if(!attempt)return {authenticated:false,reason:'invalid_oauth_attempt'};
      let identity;
      try{identity=await adapter.authenticateResponse(response,attempt);}
      catch{throw new Error('External authentication failed');}
      if(!identity||identity.provider!==provider||!validId(identity.subject))throw new Error('External authentication failed');
      const local=await identities.resolve(provider,identity.subject);
      if(!local)return {authenticated:false,reason:'identity_not_linked'};
      if(!validId(local.subjectId))throw new Error('External authentication failed');
      // The store re-locks the account and provider mapping atomically before
      // inserting the session, closing the disable/unlink race after resolve().
      const session=await sessions.issueForExternalIdentity(local.subjectId,provider,identity.subject);
      if(!session)return {authenticated:false,reason:'identity_not_linked'};
      if(!validToken(session.token)||!Number.isSafeInteger(session.expiresAt))throw new Error('External authentication failed');
      return {authenticated:true,provider,subjectId:local.subjectId,token:session.token,expiresAt:session.expiresAt};
    }
  });
}
