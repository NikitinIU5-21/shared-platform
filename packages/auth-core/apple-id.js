import {timingSafeEqual} from 'node:crypto';
import {isIP} from 'node:net';
const AUTHORIZE_ENDPOINT='https://appleid.apple.com/auth/authorize';
const TOKEN_ENDPOINT='https://appleid.apple.com/auth/token';
const JWKS_URI='https://appleid.apple.com/auth/keys';
const validId=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[\x00-\x20\x7f]/.test(v);
const validSecret=v=>typeof v==='string'&&v.length===43&&!/[^A-Za-z0-9_-]/.test(v)&&Buffer.from(v,'base64url').toString('base64url')===v;
const validJwt=v=>typeof v==='string'&&v.length>=32&&v.length<=16384&&/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(v);
function validateRedirectUri(value){
  let u;try{u=new URL(value);}catch{throw new TypeError('Invalid redirect URI');}
  const host=u.hostname.replace(/^\[|\]$/g,'');
  if(u.protocol!=='https:'||u.username||u.password||u.hash||!host||host.toLowerCase()==='localhost'||isIP(host))
    throw new TypeError('Apple redirect URI must be public HTTPS');
  return u.toString();
}
function parseResponse(response){
  if(!response||response.status!==200||typeof response.text!=='function')throw new Error('Apple OAuth request failed');
  return response.text().then(text=>{
    if(typeof text!=='string'||text.length>16384)throw new Error('Apple OAuth response invalid');
    try{const value=JSON.parse(text);if(!value||typeof value!=='object'||Array.isArray(value))throw 0;return value;}
    catch{throw new Error('Apple OAuth response invalid');}
  });
}
function sameSecret(a,b){
  if(typeof a!=='string'||typeof b!=='string')return false;
  const aa=Buffer.from(a,'utf8'),bb=Buffer.from(b,'utf8');
  return aa.length===bb.length&&timingSafeEqual(aa,bb);
}
export function createAppleIdProvider({clientId,redirectUri,clientSecretProvider,verifyIdToken,fetchImpl=globalThis.fetch,timeoutMs=5000,now=()=>Math.floor(Date.now()/1000)}){
  if(!validId(clientId)||typeof clientSecretProvider!=='function'||typeof verifyIdToken!=='function'||
      typeof fetchImpl!=='function'||!Number.isInteger(timeoutMs)||timeoutMs<1000||timeoutMs>15000||typeof now!=='function')
    throw new TypeError('Invalid Apple ID configuration');
  const callback=validateRedirectUri(redirectUri);
  async function request(body){
    try{return await parseResponse(await fetchImpl(TOKEN_ENDPOINT,{method:'POST',headers:{accept:'application/json','content-type':'application/x-www-form-urlencoded'},
      body,redirect:'error',signal:AbortSignal.timeout(timeoutMs)}));}
    catch{throw new Error('Apple OAuth request failed');}
  }
  function validateClaims(claims,nonce){
    if(!claims||typeof claims!=='object'||Array.isArray(claims)||claims.iss!=='https://appleid.apple.com'||
      !validId(claims.sub)||claims.sub.length>256||!Number.isSafeInteger(claims.iat)||!Number.isSafeInteger(claims.exp))
      throw new Error('Apple ID token claims invalid');
    const audOk=typeof claims.aud==='string'?claims.aud===clientId:
      Array.isArray(claims.aud)&&claims.aud.includes(clientId)&&claims.aud.every(x=>typeof x==='string');
    if(!audOk||(claims.azp!==undefined&&claims.azp!==clientId)||
      (Array.isArray(claims.aud)&&claims.aud.length>1&&claims.azp!==clientId))throw new Error('Apple ID token audience invalid');
    if(!sameSecret(claims.nonce,nonce))throw new Error('Apple ID token nonce invalid');
    const time=now();
    if(!Number.isSafeInteger(time)||time<0||claims.exp<=time||claims.iat>time+60||claims.exp<=claims.iat||
      claims.exp-claims.iat>86400||(claims.nbf!==undefined&&(!Number.isSafeInteger(claims.nbf)||claims.nbf<0||claims.nbf>time+60)))
      throw new Error('Apple ID token time invalid');
    return {provider:'apple',subject:claims.sub};
  }
  return {
    authorizationUrl(attempt){
      if(!validSecret(attempt?.state)||!validSecret(attempt?.nonce))throw new TypeError('Invalid OAuth attempt');
      const u=new URL(AUTHORIZE_ENDPOINT);
      u.search=new URLSearchParams({response_type:'code id_token',response_mode:'form_post',client_id:clientId,
        redirect_uri:callback,state:attempt.state,nonce:attempt.nonce}).toString();
      return u.toString();
    },
    async authenticate({code,nonce}={}){
      if(typeof code!=='string'||code.length<1||code.length>2048||/[\x00-\x20\x7f]/.test(code)||!validSecret(nonce))
        throw new TypeError('Invalid Apple authorization response');
      let secret;
      try{secret=await clientSecretProvider();}catch{throw new Error('Apple client credentials unavailable');}
      if(typeof secret!=='string'||secret.length<1||secret.length>4096||/[\x00-\x20\x7f]/.test(secret))
        throw new Error('Apple client credentials unavailable');
      const body=new URLSearchParams({grant_type:'authorization_code',code,client_id:clientId,
        client_secret:secret,redirect_uri:callback});
      secret=null;
      const token=await request(body.toString());
      if(typeof token.access_token!=='string'||token.access_token.length<1||token.access_token.length>8192||
        typeof token.token_type!=='string'||token.token_type.toLowerCase()!=='bearer'||
        !Number.isSafeInteger(token.expires_in)||token.expires_in<=0||token.expires_in>86400||!validJwt(token.id_token))
        throw new Error('Apple token response invalid');
      let claims;
      try{claims=await verifyIdToken(token.id_token,{jwksUri:JWKS_URI,issuer:'https://appleid.apple.com',
        audience:clientId,algorithms:['RS256']});}
      catch{throw new Error('Apple ID token signature verification failed');}
      return validateClaims(claims,nonce);
    },
    authenticateResponse(response={},attempt={}){
      return this.authenticate({code:response.code,nonce:attempt.nonce});
    }
  };
}
