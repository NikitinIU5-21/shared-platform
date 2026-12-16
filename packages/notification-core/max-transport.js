import {timingSafeEqual} from 'node:crypto';
const API='https://platform-api2.max.ru';
const printable=v=>typeof v==='string'&&v.length>=8&&v.length<=1024&&!/[^\x21-\x7e]/.test(v);
const userId=v=>typeof v==='string'&&/^[1-9][0-9]{0,15}$/.test(v)&&!/[^0-9]/.test(v)&&Number(v)<=4503599627370495;
const plain=(v,max,multi=false)=>typeof v==='string'&&v.trim()!==''&&Buffer.byteLength(v)<=max&&Buffer.from(v).toString('utf8')===v&&!(multi?/[\x00-\x09\x0b-\x1f\x7f]/:/[\x00-\x1f\x7f]/).test(v);
async function jsonResponse(r){
  if(r?.status!==200||!r.body||typeof r.body.getReader!=='function')return null;
  const reader=r.body.getReader(),chunks=[];let size=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>32768){await reader.cancel();return null;}chunks.push(Buffer.from(value));}
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }finally{reader.releaseLock();}
}
async function send({accessToken,fetchImpl,timeoutMs,user,destination,body}){
  if(!userId(destination)||!plain(body,4000,true))return false;
  const url=new URL('/messages',API);url.searchParams.set('user_id',destination);url.searchParams.set('disable_link_preview','true');
  try{
    const r=await jsonResponse(await fetchImpl(url.href,{method:'POST',redirect:'error',signal:AbortSignal.timeout(timeoutMs),
      headers:{authorization:accessToken,'content-type':'application/json',accept:'application/json'},body:JSON.stringify({text:body})}));
    const m=r?.message,recipient=m?.recipient;
    return typeof m?.body?.mid==='string'&&m.body.mid.length>0&&recipient?.chat_type==='dialog'&&String(recipient.user_id)===destination;
  }catch{return false;}
}
function config(accessToken,fetchImpl,timeoutMs){
  if(!printable(accessToken)||typeof fetchImpl!=='function'||!Number.isInteger(timeoutMs)||timeoutMs<1000||timeoutMs>15000)throw new TypeError('Invalid MAX configuration');
}
export function createMaxTransport({accessToken,fetchImpl=globalThis.fetch,timeoutMs=5000}){
  config(accessToken,fetchImpl,timeoutMs);
  return async m=>{
    if(m?.channel!=='max'||!plain(m.subject,256)||!plain(m.body,4096,true)||
      !['password_changed','reminder','system'].includes(m.kind))return false;
    const body=m.subject+'\n\n'+m.body;
    if([...body].length>4000)return false;
    return send({accessToken,fetchImpl,timeoutMs,destination:m.destination,body});
  };
}
// Queue-safe transport: the application-owned binding must still be active immediately before dispatch.
export function createMaxBoundTransport({accessToken,isDestinationActive,fetchImpl=globalThis.fetch,timeoutMs=5000}){
  if(typeof isDestinationActive!=='function')throw new TypeError('Invalid MAX binding guard');
  const send=createMaxTransport({accessToken,fetchImpl,timeoutMs});
  return async m=>{
    if(m?.channel!=='max'||!userId(m.destination))return false;
    try{if(await isDestinationActive(m.destination)!==true)return false;}catch{return false;}
    return send(m);
  };
}
// Internal enrollment-only path. Never expose this as a generic user-controlled message operation.
export function createMaxLinkCodeSender({accessToken,fetchImpl=globalThis.fetch,timeoutMs=5000}){
  config(accessToken,fetchImpl,timeoutMs);
  return async ({userId:destination,code}={})=>{
    if(!userId(destination)||typeof code!=='string'||!/^[0-9]{6}$/.test(code))return false;
    return send({accessToken,fetchImpl,timeoutMs,destination,body:'Код подтверждения привязки MAX: '+code+'. Действует 10 минут. Никому не сообщайте код.'});
  };
}
export function createMaxWebhookVerifier(secret){
  if(typeof secret!=='string'||secret.length<32||secret.length>256||/[^A-Za-z0-9_-]/.test(secret))throw new TypeError('Invalid MAX webhook secret');
  return provided=>{
    if(typeof provided!=='string'||provided.length!==secret.length||/[^A-Za-z0-9_-]/.test(provided))return false;
    const a=Buffer.from(provided),b=Buffer.from(secret);
    return a.length===b.length&&timingSafeEqual(a,b);
  };
}
export function createMaxWebhookSubscription({accessToken,fetchImpl=globalThis.fetch,timeoutMs=5000}){
  config(accessToken,fetchImpl,timeoutMs);
  return async ({webhookUrl,secret}={})=>{
    if(typeof webhookUrl!=='string'||webhookUrl.length>2048||!webhookUrl.startsWith('https://')||
      typeof secret!=='string'||secret.length<32||secret.length>256||/[^A-Za-z0-9_-]/.test(secret))return false;
    try{
      const r=await jsonResponse(await fetchImpl(API+'/subscriptions',{method:'POST',redirect:'error',signal:AbortSignal.timeout(timeoutMs),
        headers:{authorization:accessToken,'content-type':'application/json',accept:'application/json'},
        body:JSON.stringify({url:webhookUrl,update_types:['bot_started','bot_stopped'],secret})}));
      return r?.success===true;
    }catch{return false;}
  };
}
