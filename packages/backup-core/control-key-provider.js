const PURPOSE='backup-control-catalog-v1';
const printable=(v,n)=>typeof v==='string'&&v.length>=1&&v.length<=n&&/^[\x21-\x7e]+$/.test(v)&&!/[\r\n]/.test(v);
function scopeOf(c){
 if(!printable(c?.applicationId,256)||!printable(c?.environment,128)||c?.purpose!==PURPOSE)throw new Error('Invalid control key scope');
 return Object.freeze({applicationId:c.applicationId,environment:c.environment,purpose:PURPOSE});
}
function reference(keyId,version){
 if(typeof keyId!=='string'||keyId.length<1||keyId.length>64||/[^A-Za-z0-9_-]/.test(keyId)||!Number.isSafeInteger(version)||version<1)throw new Error('Invalid control key reference');
 return {keyId,version};
}
export function createControlKeyProvider({active,resolve}={}){
 if(typeof active!=='function'||typeof resolve!=='function')throw new Error('Invalid control key provider');
 function validate(row,scope,expected,write){
  try{
   if(!row||row.applicationId!==scope.applicationId||row.environment!==scope.environment||row.purpose!==scope.purpose)throw new Error('Control key scope mismatch');
   const ref=reference(row.keyId,row.version);
   if(expected&&(ref.keyId!==expected.keyId||ref.version!==expected.version))throw new Error('Control key reference mismatch');
   if(row.state!=='active'&&(write||row.state!=='decrypt-only'))throw new Error('Control key unavailable');
   if(!Buffer.isBuffer(row.key)||row.key.length!==32)throw new Error('Invalid control key material');
   return {...ref,key:Buffer.from(row.key)};
  }finally{if(Buffer.isBuffer(row?.key))row.key.fill(0);}
 }
 return Object.freeze({
  active(context){const scope=scopeOf(context);return validate(active(scope),scope,null,true);},
  resolve(context,keyId,version){const scope=scopeOf(context),ref=reference(keyId,version);return validate(resolve(scope,keyId,version),scope,ref,false);}
 });
}
