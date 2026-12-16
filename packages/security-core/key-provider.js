const validKeyId=value=>typeof value==='string'&&value.length>=1&&value.length<=128&&!/[^\x21-\x7e]/.test(value);
export function createKeyProvider({activeKeyId,resolveKey}={}){
  if(!validKeyId(activeKeyId)||typeof resolveKey!=='function')
    throw new TypeError('Invalid key provider configuration');
  function getKey(keyId){
    if(!validKeyId(keyId))throw new TypeError('Invalid key ID');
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
