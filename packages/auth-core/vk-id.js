const AUTHORIZE_ENDPOINT='https://id.vk.ru/authorize';
const TOKEN_ENDPOINT='https://id.vk.ru/oauth2/auth';
const validClientId=v=>typeof v==='string'&&/^[0-9]{1,20}$/.test(v);
const validSecret=v=>typeof v==='string'&&v.length===43&&!/[^A-Za-z0-9_-]/.test(v)&&Buffer.from(v,'base64url').toString('base64url')===v;
function validateRedirectUri(value){
  let u;try{u=new URL(value);}catch{throw new TypeError('Invalid redirect URI');}
  const local=['localhost','127.0.0.1','[::1]'].includes(u.hostname);
  if((u.protocol!=='https:'&&!(u.protocol==='http:'&&local))||u.username||u.password||u.hash)throw new TypeError('Invalid redirect URI');
  return u.toString();
}
function parseResponse(response){
  if(!response||response.status!==200||typeof response.text!=='function')throw new Error('VK ID request failed');
  return response.text().then(text=>{
    if(typeof text!=='string'||text.length>16384)throw new Error('VK ID response invalid');
    try{return JSON.parse(text);}catch{throw new Error('VK ID response invalid');}
  });
}
export function createVkIdProvider({clientId,redirectUri,fetchImpl=globalThis.fetch,timeoutMs=5000}){
  if(!validClientId(clientId)||typeof fetchImpl!=='function'||!Number.isInteger(timeoutMs)||timeoutMs<1000||timeoutMs>15000)throw new TypeError('Invalid VK ID configuration');
  const callback=validateRedirectUri(redirectUri);
  async function request(url,options){
    try{return await parseResponse(await fetchImpl(url,{...options,redirect:'error',signal:AbortSignal.timeout(timeoutMs)}));}
    catch{throw new Error('VK ID request failed');}
  }
  return {
    authorizationUrl(attempt){
      if(!validSecret(attempt?.state)||!validSecret(attempt?.codeChallenge)||attempt?.codeChallengeMethod!=='S256')throw new TypeError('Invalid OAuth attempt');
      const url=new URL(AUTHORIZE_ENDPOINT);
      url.search=new URLSearchParams({response_type:'code',client_id:clientId,redirect_uri:callback,
        state:attempt.state,code_challenge:attempt.codeChallenge,code_challenge_method:'s256'}).toString();
      return url.toString();
    },
    async authenticate({code,deviceId,state,verifier}={}){
      if(typeof code!=='string'||code.length<1||code.length>2048||/[^\x21-\x7e]/.test(code)||
        typeof deviceId!=='string'||deviceId.length<6||deviceId.length>50||/[^\x20-\x7e]/.test(deviceId)||
        !validSecret(state)||!validSecret(verifier))throw new TypeError('Invalid VK ID authorization response');
      const url=new URL(TOKEN_ENDPOINT);
      url.search=new URLSearchParams({grant_type:'authorization_code',redirect_uri:callback,client_id:clientId,
        code_verifier:verifier,state,device_id:deviceId}).toString();
      const token=await request(url.toString(),{method:'POST',headers:{accept:'application/json','content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({code}).toString()});
      const userId=typeof token?.user_id==='number'&&Number.isSafeInteger(token.user_id)&&token.user_id>0
        ?String(token.user_id)
        :typeof token?.user_id==='string'&&/^[0-9]{1,32}$/.test(token.user_id)&&/[1-9]/.test(token.user_id)
          ?token.user_id:null;
      if(!token||token.state!==state||!userId||typeof token.access_token!=='string'||
        token.access_token.length<1||token.access_token.length>8192||
        typeof token.token_type!=='string'||token.token_type.toLowerCase()!=='bearer'||
        !Number.isSafeInteger(token.expires_in)||token.expires_in<=0)throw new Error('VK ID token response invalid');
      // Keep VK access/refresh/ID tokens server-side only; this adapter discards them.
      return {provider:'vk',subject:userId};
    },
    authenticateResponse(response={},attempt={}){
      return this.authenticate({code:response.code,deviceId:response.device_id??response.deviceId,state:response.state,verifier:attempt.verifier});
    }
  };
}
