import {randomBytes,randomInt,createHash,createHmac,timingSafeEqual} from 'node:crypto';
const hex=v=>typeof v==='string'&&v.length===64&&!/[^a-f0-9]/.test(v);
const id=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[^\x21-\x7e]/.test(v);
const hash=v=>createHash('sha256').update(v,'ascii').digest('hex');
const trusted=c=>c?.sessionVerified===true&&c?.reauthenticated===true&&id(c.subjectId)&&hex(c.sessionBinding);
const secret=v=>typeof v==='string'&&v.length>=32&&v.length<=256&&!/[^A-Za-z0-9_-]/.test(v);
const numeric=v=>Number.isSafeInteger(v)&&v>0&&v<=4503599627370495;
const authenticated=(provided,expected)=>secret(provided)&&provided.length===expected.length&&timingSafeEqual(Buffer.from(provided),Buffer.from(expected));
export function createMaxLink({store,applicationId,botUsername,botId,webhookSecret,codeKey}){
  if(!id(applicationId)||typeof botUsername!=='string'||botUsername.length<3||botUsername.length>64||/[^A-Za-z0-9_.-]/.test(botUsername)||
    !numeric(botId)||!secret(webhookSecret)||!Buffer.isBuffer(codeKey)||codeKey.length!==32||
    !store||!['begin','claim','confirm','revokeByUserId'].every(k=>typeof store[k]==='function'))throw new TypeError('Invalid MAX bot configuration');
  const scope={applicationId,botId:String(botId)};
  const codeDigest=(attemptId,code)=>createHmac('sha256',codeKey).update(['max-link-v1',applicationId,String(botId),attemptId,code].join('\0')).digest('hex');
  return {
    async begin(context){
      if(!trusted(context))return {issued:false};
      const token=randomBytes(32).toString('hex'),attemptId=hash(token);
      const r=await store.begin({...scope,subjectId:context.subjectId,sessionDigest:hash(context.sessionBinding),attemptId,ttlSeconds:600});
      if(!r)return {issued:false};
      if(!Number.isSafeInteger(r.expiresAt))throw Error('Invalid link store result');
      return {issued:true,attemptId,url:'https://max.ru/'+botUsername+'?start='+token,expiresAt:r.expiresAt};
    },
    // Internal authenticated webhook only. Caller acknowledges the webhook separately with HTTP 200.
    async claim(update,providedSecret){
      if(!authenticated(providedSecret,webhookSecret))return {claimed:false};
      const u=update?.user;
      if(update?.update_type!=='bot_started'||update?.is_channel===true||u?.is_bot!==false||!numeric(u?.user_id)||
        typeof update.payload!=='string'||!hex(update.payload))return {claimed:false};
      const attemptId=hash(update.payload),code=String(randomInt(1000000)).padStart(6,'0'),userId=String(u.user_id);
      const r=await store.claim({...scope,attemptId,userId,codeDigest:codeDigest(attemptId,code)});
      if(r!==true)return {claimed:false};
      return {claimed:true,userId,code};
    },
    async stop(update,providedSecret){
      if(!authenticated(providedSecret,webhookSecret))return {processed:false};
      const u=update?.user;
      if(update?.update_type!=='bot_stopped'||!numeric(update.timestamp)||!numeric(update.chat_id)||
        u?.is_bot!==false||!numeric(u.user_id))return {processed:false};
      return {processed:await store.revokeByUserId(String(u.user_id))===true};
    },
    async confirm(input,context){
      if(!trusted(context)||context.confirmed!==true||!hex(input?.attemptId)||typeof input?.code!=='string'||input.code.length!==6||/[^0-9]/.test(input.code))return {linked:false};
      return {linked:await store.confirm({...scope,subjectId:context.subjectId,sessionDigest:hash(context.sessionBinding),attemptId:input.attemptId,codeDigest:codeDigest(input.attemptId,input.code)})===true};
    }
  };
}
