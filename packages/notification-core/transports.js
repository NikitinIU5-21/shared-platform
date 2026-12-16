function mailbox(v){
  return typeof v==='string'&&v.length<=254&&/^[A-Za-z0-9.!#$%&'*+/=?^_{}|~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(v)&&!/[^\x21-\x7e]/.test(v);
}
function plain(v,max,multi=false){
  return typeof v==='string'&&v.trim()!==''&&Buffer.byteLength(v)<=max&&Buffer.from(v).toString('utf8')===v&&
    !(multi?/[\x00-\x09\x0b-\x1f\x7f]/:/[\x00-\x1f\x7f]/).test(v);
}
function message(m,channel){
  return m?.channel===channel&&plain(m.subject,256)&&plain(m.body,4096,true);
}
// The application supplies nodemailer.createTransport from a reviewed installed version.
export function createSmtpTransport({createTransport,host,port=465,username,password,from}){
  if(typeof createTransport!=='function'||typeof host!=='string'||host.length>253||
    !/^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(host)||/[^A-Za-z0-9.-]/.test(host)||
    ![465,587].includes(port)||!plain(username,512)||!plain(password,1024)||!mailbox(from))throw new TypeError('Invalid SMTP configuration');
  const client=createTransport({host,port,secure:port===465,requireTLS:port===587,ignoreTLS:false,
    auth:{user:username,pass:password},tls:{rejectUnauthorized:true,minVersion:'TLSv1.2'},
    connectionTimeout:10000,greetingTimeout:10000,socketTimeout:20000,
    logger:false,debug:false,disableFileAccess:true,disableUrlAccess:true});
  if(!client||typeof client.sendMail!=='function')throw new TypeError('Invalid SMTP client');
  return async m=>{
    if(!message(m,'email')||!mailbox(m.destination))return false;
    try{
      const r=await client.sendMail({from,to:m.destination,envelope:{from,to:[m.destination]},subject:m.subject,text:m.body,disableFileAccess:true,disableUrlAccess:true});
      return Array.isArray(r?.accepted)&&r.accepted.length===1&&r.accepted[0]===m.destination&&Array.isArray(r.rejected)&&r.rejected.length===0;
    }catch{return false;}
  };
}
async function smallJson(r){
  if(r?.status!==200||!r.body||typeof r.body.getReader!=='function')return null;
  const reader=r.body.getReader(), chunks=[];
  let size=0;
  try{
    while(true){
      const {done,value}=await reader.read();if(done)break;
      size+=value.byteLength;if(size>32768){await reader.cancel();return null;}chunks.push(Buffer.from(value));
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }finally{reader.releaseLock();}
}
export function createTelegramTransport({botToken,fetchImpl=globalThis.fetch,timeoutMs=5000}){
  if(typeof botToken!=='string'||botToken.length>256||!/^[0-9]{1,20}:[A-Za-z0-9_-]{20,200}$/.test(botToken)||/[^A-Za-z0-9:_-]/.test(botToken)||
    typeof fetchImpl!=='function'||!Number.isInteger(timeoutMs)||timeoutMs<1000||timeoutMs>15000)throw new TypeError('Invalid Telegram configuration');
  const url='https://api.telegram.org/bot'+botToken+'/sendMessage';
  return async m=>{
    if(!message(m,'telegram')||typeof m.destination!=='string'||!/^[1-9][0-9]{0,15}$/.test(m.destination)||/[^0-9]/.test(m.destination)||Number(m.destination)>4503599627370495||
      !['password_changed','reminder','system'].includes(m.kind))return false;
    const body=m.subject+'\n\n'+m.body;
    if([...body].length>4096)return false;
    try{
      const r=await smallJson(await fetchImpl(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(timeoutMs),headers:{'content-type':'application/json',accept:'application/json'},body:JSON.stringify({chat_id:Number(m.destination),text:body,protect_content:true,link_preview_options:{is_disabled:true}})}));
      return r?.ok===true&&Number.isSafeInteger(r.result?.message_id)&&r.result.message_id>0&&r.result?.chat?.type==='private'&&String(r.result.chat.id)===m.destination;
    }catch{return false;}
  };
}
