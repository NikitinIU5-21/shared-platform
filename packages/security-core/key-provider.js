const KEY_ID=/^[\x21-\x7e]{1,128}$/;
export function createKeyProvider({activeKeyId,resolveKey}={}){
  if(typeof activeKeyId!=='string'||!KEY_ID.test(activeKeyId)||typeof resolveKey!=='function')
    throw new TypeError('Invalid key provider configuration');
  function getKey(keyId){
    if(typeof keyId!=='string'||!KEY_ID.test(keyId))throw new TypeError('Invalid key ID');
    let value;
    try{value=resolveKey(keyId);}catch{throw new Error('Encryption key unavailable');}
    if(!Buffer.isBuffer(value)||value.length!==32)throw new Error('Encryption key unavailable');
    return Buffer.from(value);
  }
  getKey(activeKeyId).fill(0);
  return Object.freeze({
    activeKeyId,
    getKey,
    getActiveKey(){return {keyId:activeKeyId,key:getKey(activeKeyId)};}
  });
}
