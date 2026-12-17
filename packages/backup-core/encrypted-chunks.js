import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {MAX_BACKUP_CHUNK_BYTES} from './index.js';
const magic=Buffer.from('SBK1','ascii');
export const MAX_BACKUP_PLAINTEXT_BYTES=MAX_BACKUP_CHUNK_BYTES-161;
const id=(v,max)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function context(c){
  if(!id(c?.applicationId,256)||!id(c.environment,128)||!hex(c.backupId)||!hex(c.streamId)||!Number.isInteger(c.index)||c.index<0||c.index>4294967295)throw Error('Invalid backup chunk context');
  return [c.applicationId,c.environment,c.backupId,c.streamId,c.index];
}
function aad(c,keyId,size){return Buffer.from(JSON.stringify(['shared-platform-backup-chunk',1,...c,keyId,size]),'utf8');}
// Use a dedicated backup key provider, bound by the host to app/environment/purpose.
export function createBackupChunkCodec({keyProvider}={}){
  if(typeof keyProvider?.getActiveKey!=='function'||typeof keyProvider?.getKey!=='function')throw Error('Invalid backup key provider');
  function encrypt(input={}){
    const c=context(input),plain=input.bytes;
    if(!Buffer.isBuffer(plain)||plain.length<1||plain.length>MAX_BACKUP_PLAINTEXT_BYTES)throw Error('Invalid backup plaintext size');
    let key;
    try{
      const active=keyProvider.getActiveKey();key=active.key;const keyId=active.keyId;
      if(!id(keyId,128)||!Buffer.isBuffer(key)||key.length!==32)throw Error('Invalid backup key');
      const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv,{authTagLength:16});
      cipher.setAAD(aad(c,keyId,plain.length));
      const data=Buffer.concat([cipher.update(plain),cipher.final()]);
      return Buffer.concat([magic,Buffer.from([keyId.length]),Buffer.from(keyId,'ascii'),iv,cipher.getAuthTag(),data]);
    }catch{throw Error('Backup encryption failed');}
    finally{if(Buffer.isBuffer(key))key.fill(0);}
  }
  function decrypt(input={}){
    const c=context(input),bytes=input.bytes;
    if(!Buffer.isBuffer(bytes)||bytes.length<35||bytes.length>MAX_BACKUP_CHUNK_BYTES||!bytes.subarray(0,4).equals(magic))throw Error('Invalid encrypted backup chunk');
    const n=bytes[4],offset=5+n,size=bytes.length-offset-28;
    if(n<1||n>128||size<1||size>MAX_BACKUP_PLAINTEXT_BYTES)throw Error('Invalid encrypted backup chunk');
    const keyId=bytes.subarray(5,offset).toString('latin1');
    if(!id(keyId,128)||(input.expectedKeyId!==undefined&&input.expectedKeyId!==keyId))throw Error('Invalid encrypted backup chunk');
    let key,part,tail;
    try{
      key=keyProvider.getKey(keyId);
      if(!Buffer.isBuffer(key)||key.length!==32)throw Error('Invalid backup key');
      const decipher=createDecipheriv('aes-256-gcm',key,bytes.subarray(offset,offset+12),{authTagLength:16});
      decipher.setAAD(aad(c,keyId,size));decipher.setAuthTag(bytes.subarray(offset+12,offset+28));
      part=decipher.update(bytes.subarray(offset+28));tail=decipher.final();
      return Buffer.concat([part,tail]);
    }catch{throw Error('Backup authentication failed');}
    finally{if(Buffer.isBuffer(key))key.fill(0);if(part)part.fill(0);if(tail)tail.fill(0);}
  }
  return Object.freeze({encrypt,decrypt});
}
