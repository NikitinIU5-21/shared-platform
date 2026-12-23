// Internal representation for future encrypted contact stores. No plaintext fallback.
export function createDisplayNameCodec({codec,resolveKeyId}){
 if(typeof codec?.seal!=='function'||typeof codec?.open!=='function'||typeof resolveKeyId!=='function')throw new TypeError('Invalid display name codec dependencies');
 const scope=(s,contactId)=>({...s,contactId,pointId:contactId,kind:'displayName'});
 const prefix='crm-name:v1:';
 return Object.freeze({
 async seal(s,contactId,value){
  const r=scope(s,contactId);
  const envelope=await codec.seal(r,value,await resolveKeyId(r));
  return prefix+JSON.stringify(envelope);
 },
 async open(s,contactId,value){
  if(typeof value!=='string'||!value.startsWith(prefix)||value.length>8192)throw new Error('Invalid protected display name');
  let envelope;
  try{envelope=JSON.parse(value.slice(prefix.length));}catch{throw new Error('Invalid protected display name');}
  return codec.open(scope(s,contactId),envelope);
 }
 });
}
