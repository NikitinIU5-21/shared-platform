import {decryptBytes,encryptBytes} from './index.js';
export function rotateEnvelope(envelope,{keyProvider,context}={}){
  if(!keyProvider||typeof keyProvider.getKey!=='function'||typeof keyProvider.getActiveKey!=='function')
    throw new TypeError('Invalid key provider');
  const active=keyProvider.getActiveKey();
  if(!active||typeof active.keyId!=='string'||!Buffer.isBuffer(active.key)||active.key.length!==32)
    throw new TypeError('Invalid active key');
  const sourceId=envelope?.keyId;
  let sourceKey,plaintext;
  try{
    sourceKey=sourceId===active.keyId?Buffer.from(active.key):keyProvider.getKey(sourceId);
    if(!Buffer.isBuffer(sourceKey)||sourceKey.length!==32)throw new TypeError('Invalid source key');
    plaintext=decryptBytes(envelope,{key:sourceKey,keyId:sourceId,context});
    if(sourceId===active.keyId)return {rotated:false,envelope};
    return {rotated:true,envelope:encryptBytes(plaintext,{key:active.key,keyId:active.keyId,context})};
  }finally{
    sourceKey?.fill(0);
    active.key.fill(0);
    plaintext?.fill(0);
  }
}
