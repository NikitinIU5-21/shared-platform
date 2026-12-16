const channels = new Set(['email','phone','telegram','max']);
const locales = new Set(['ru','en']);
function text(value,max, multiline=false) {
  if(typeof value!=='string'||value.trim()===''||Buffer.byteLength(value)>max||
    Buffer.from(value).toString('utf8')!==value||
    (multiline?/[\x00-\x09\x0b-\x1f\x7f]/:/[\x00-\x1f\x7f]/).test(value))throw new TypeError('Invalid notification text');
  return value;
}
function resetUrl(value){
  if(typeof value!=='string'||Buffer.byteLength(value)>2048||/[\x00-\x20\x7f]/.test(value))throw new TypeError('Invalid password reset URL');
  let url;try{url=new URL(value);}catch{throw new TypeError('Invalid password reset URL');}
  if(url.protocol!=='https:'||!url.hostname||url.username||url.password||url.hash)throw new TypeError('Invalid password reset URL');
  return value;
}
function destination(channel,value){
  text(value,254);
  if(channel==='email'&&!/^[\x21-\x7e]+@[\x21-\x7e]+\.[\x21-\x7e]+$/.test(value))throw new TypeError('Invalid email destination');
  if(channel==='email'&&(value.split('@').length!==2||/\s/.test(value)))throw new TypeError('Invalid email destination');
  if(channel==='phone'&&!/^\+[1-9][0-9]{7,14}$/.test(value))throw new TypeError('Invalid phone destination');
  if((channel==='telegram'||channel==='max')&&!/^[A-Za-z0-9_-]{1,128}$/.test(value))throw new TypeError('Invalid messenger destination');
  return value;
}
export function createNotificationService({applicationName,transports,locale='ru',now=()=>Math.floor(Date.now()/1000)}){
  const app=text(applicationName,100);
  if(!locales.has(locale)||!transports||typeof transports!=='object'||typeof now!=='function')throw new TypeError('Invalid notification configuration');
  const routes=new Map(Object.entries(transports));
  for(const [channel,send] of routes)if(!channels.has(channel)||typeof send!=='function')throw new TypeError('Invalid transport');
  function render(kind,data){
    const ru=locale==='ru';
    if(kind==='contact_verification'){
      const {code,expiresAt}=data??{},time=now();
      if(typeof code!=='string'||code.length!==6||/[^0-9]/.test(code)||!Number.isSafeInteger(time)||!Number.isSafeInteger(expiresAt)||expiresAt<=time||expiresAt-time>600)throw new TypeError('Invalid verification message');
      return {subject:ru?app+': код подтверждения':app+': verification code',body:ru?app+': код '+code+'. Действует не более 10 минут. Никому не сообщайте код.':app+': code '+code+'. Valid for up to 10 minutes. Do not share it.'};
    }
    if(kind==='password_changed')return {subject:ru?app+': пароль изменён':app+': password changed',body:ru?'Пароль вашей учётной записи в '+app+' был изменён. Если это сделали не вы, обратитесь в службу поддержки приложения.':'Your '+app+' account password was changed. If this was not you, contact application support.'};
    if(kind==='password_reset'){
      const url=resetUrl(data?.resetUrl),time=now(),expiresAt=data?.expiresAt;
      if(!Number.isSafeInteger(time)||!Number.isSafeInteger(expiresAt)||expiresAt<=time||expiresAt-time>3600)throw new TypeError('Invalid password reset message');
      return {subject:ru?app+': восстановление доступа':app+': password reset',body:ru?'Для смены пароля перейдите по ссылке: '+url+'. Если вы не запрашивали восстановление, проигнорируйте это сообщение. Ссылка действует ограниченное время.':'To reset your password, open: '+url+'. If you did not request this, ignore this message. The link expires soon.'};
    }
    if(kind==='reminder'||kind==='system')return {subject:app+': '+text(data?.title,140),body:text(data?.body,1000,true)};
    throw new TypeError('Unknown notification kind');
  }
  function prepare({channel,to,kind,data}={}){
    if(!channels.has(channel))throw new TypeError('Invalid channel');
    const target=destination(channel,to);
    if((kind==='contact_verification'||kind==='password_reset')&&!['email','phone'].includes(channel))throw new TypeError('Unsupported verification channel');
    const message=render(kind,data);
    return {channel,destination:target,subject:message.subject,body:message.body,kind};
  }
  async function send(input={}){
    const message=prepare(input),channel=message.channel;
    if(!routes.has(channel))return {accepted:false,reason:'channel_disabled'};
    try{
      const ok=await routes.get(channel)(message);
      return ok===true?{accepted:true}:{accepted:false,reason:'delivery_failed'};
    }catch{return {accepted:false,reason:'delivery_failed'};}
  }
  return {prepare,send,async deliverContactVerification({channel,destination,code,expiresAt}={}){
    return (await send({channel,to:destination,kind:'contact_verification',data:{code,expiresAt}})).accepted;
  },async deliverPasswordReset({channel,destination,resetUrl,expiresAt}={}){
    return (await send({channel,to:destination,kind:'password_reset',data:{resetUrl,expiresAt}})).accepted;
  }};
}
