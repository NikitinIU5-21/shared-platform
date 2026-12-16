const AUTHORIZE_ENDPOINT='https://oauth.yandex.ru/authorize';
const TOKEN_ENDPOINT='https://oauth.yandex.ru/token';
const USERINFO_ENDPOINT='https://login.yandex.ru/info';
const validId=v=>typeof v==='string'&&v.length>=1&&v.length<=128&&!/[^A-Za-z0-9._-]/.test(v);
const validSecret=v=>typeof v==='string'&&v.length===43&&!/[^A-Za-z0-9_-]/.test(v)&&Buffer.from(v,'base64url').toString('base64url')===v;
function validateRedirectUri(value){
  let u;try{u=new URL(value);}catch{throw new TypeError('Invalid redirect URI');}
  const local=['localhost','127.0.0.1','[::1]'].includes(u.hostname);
  if((u.protocol!=='https:'&&!(u.protocol==='http:'&&local))||u.username||u.password||u.hash)throw new TypeError('Invalid redirect URI');
  return u.toString();
}
function readJson(response){
  if(!response||response.status!==200||typeof response.text!=='function')throw new Error('Yandex OAuth request failed');
  return response.text().then(text=>{
    if(typeof text!=='string'||text.length>16384)throw new Error('Yandex OAuth response invalid');
    try{return JSON.parse(text);}catch{throw new Error('Yandex OAuth response invalid');}
  });
}
export function createYandexIdProvider({clientId,redirectUri,fetchImpl=globalThis.fetch,timeoutMs=5000}){
  if(!validId(clientId)||typeof fetchImpl!=='function'||!Number.isInteger(timeoutMs)||timeoutMs<1000||timeoutMs>15000)throw new TypeError('Invalid Yandex configuration');
  const callback=validateRedirectUri(redirectUri);
  async function request(url,options){
    try{return await readJson(await fetchImpl(url,{...options,redirect:'error',signal:AbortSignal.timeout(timeoutMs)}));}
    catch{throw new Error('Yandex OAuth request failed');}
  }
  return {
    authorizationUrl(attempt){
      if(!validSecret(attempt?.state)||!validSecret(attempt?.codeChallenge)||attempt?.codeChallengeMethod!=='S256')throw new TypeError('Invalid OAuth attempt');
      const url=new URL(AUTHORIZE_ENDPOINT);
      url.search=new URLSearchParams({response_type:'code',client_id:clientId,redirect_uri:callback,
        scope:'login:info',state:attempt.state,code_challenge:attempt.codeChallenge,code_challenge_method:'S256'}).toString();
      return url.toString();
    },
    async authenticate({code,verifier}={}){
      if(typeof code!=='string'||code.length<1||code.length>2048||/[^\x21-\x7e]/.test(code)||!validSecret(verifier))throw new TypeError('Invalid authorization response');
      const tokenBody=new URLSearchParams({grant_type:'authorization_code',code,client_id:clientId,code_verifier:verifier});
      const token=await request(TOKEN_ENDPOINT,{method:'POST',headers:{accept:'application/json','content-type':'application/x-www-form-urlencoded'},body:tokenBody.toString()});
      if(!token||typeof token.access_token!=='string'||token.access_token.length<1||token.access_token.length>8192||
        typeof token.token_type!=='string'||token.token_type.toLowerCase()!=='bearer'||
        !Number.isSafeInteger(token.expires_in)||token.expires_in<=0)throw new Error('Yandex token response invalid');
      const infoUrl=new URL(USERINFO_ENDPOINT);infoUrl.searchParams.set('format','json');
      const profile=await request(infoUrl.toString(),{method:'GET',headers:{accept:'application/json',authorization:'OAuth '+token.access_token}});
      if(!profile||profile.client_id!==clientId||typeof profile.psuid!=='string'||profile.psuid.length<1||profile.psuid.length>256||/[\x00-\x20\x7f]/.test(profile.psuid))throw new Error('Yandex identity response invalid');
      // Deliberately discard OAuth access/refresh tokens and unrequested personal data.
      return {provider:'yandex',subject:profile.psuid};
    },
    authenticateResponse(response={},attempt={}){
      return this.authenticate({code:response.code,verifier:attempt.verifier});
    }
  };
}
