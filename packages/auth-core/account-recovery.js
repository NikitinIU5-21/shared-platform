const channels=new Set(['email','phone']);
const id=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[^\x21-\x7e]/.test(v);
function httpsUrl(value){
  if(typeof value!=='string'||Buffer.byteLength(value)>2048||/[\x00-\x20\x7f]/.test(value))throw new TypeError('Invalid password reset URL');
  let url;
  try{url=new URL(value);}catch{throw new TypeError('Invalid password reset URL');}
  if(url.protocol!=='https:'||!url.hostname||url.username||url.password||url.hash)throw new TypeError('Invalid password reset URL');
  return value;
}
export function createAccountRecovery({profileService,passwordResetService,buildResetUrl,deliver,enabledChannels=['email','phone']}={}){
  if(!profileService||typeof profileService.getVerifiedContact!=='function'||
    !passwordResetService||typeof passwordResetService.issue!=='function'||
    typeof buildResetUrl!=='function'||typeof deliver!=='function'||
    !Array.isArray(enabledChannels)||enabledChannels.some(c=>!channels.has(c)))
    throw new TypeError('Invalid account recovery configuration');
  const allowed=new Set(enabledChannels);
  return {
    async request(input={}){
      const generic={requested:true},channel=input?.channel,contact=input?.contact;
      if(!allowed.has(channel)||typeof contact!=='string'||contact.length<1||contact.length>256)return generic;
      let verified;
      try{verified=await profileService.getVerifiedContact(channel,contact);}
      catch(error){if(error instanceof TypeError)return generic;throw error;}
      if(!verified||!id(verified.subjectId)||verified.channel!==channel||typeof verified.value!=='string'||!verified.value)return generic;
      const issued=await passwordResetService.issue(verified.subjectId,{recoveryAuthorized:true});
      if(!issued)return generic;
      const resetUrl=httpsUrl(buildResetUrl({token:issued.token,expiresAt:issued.expiresAt}));
      try{await deliver({channel,destination:verified.value,resetUrl,expiresAt:issued.expiresAt});}catch{}
      return generic;
    }
  };
}
