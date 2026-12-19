import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
const MAGIC=Buffer.from('BCK2');
const MAX=8388608;
const aad=(c,h)=>Buffer.concat([h,Buffer.from(JSON.stringify([c.applicationId,c.environment,c.snapshotId,c.generation,c.purpose]))]);
function check(v){if(!v)throw new Error('Invalid control key envelope');}
export function createControlKeyEnvelope({provider}={}){
 check(typeof provider?.active==='function'&&typeof provider?.resolve==='function');
 return Object.freeze({
 encrypt(c){
  check(Buffer.isBuffer(c.bytes)&&c.bytes.length>0&&c.bytes.length<=MAX);
  const k=provider.active(c);
  try{
   const id=Buffer.from(k.keyId,'ascii'),h=Buffer.alloc(13+id.length);
   MAGIC.copy(h);h[4]=id.length;h.writeBigUInt64BE(BigInt(k.version),5);id.copy(h,13);
   const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',k.key,iv);
   cipher.setAAD(aad(c,h));
   const body=Buffer.concat([cipher.update(c.bytes),cipher.final()]);
   return Buffer.concat([h,iv,cipher.getAuthTag(),body]);
  }finally{k.key.fill(0);}
 },
 decrypt(c){
  const b=c.bytes;
  check(Buffer.isBuffer(b)&&b.length>=43&&b.length<=MAX+105&&b.subarray(0,4).equals(MAGIC));
  const n=b[4],end=13+n;
  check(n>=1&&n<=64&&b.length>end+28&&b.length-end-28<=MAX);
  const v=b.readBigUInt64BE(5),id=b.subarray(13,end).toString('latin1');
  check(v>=1n&&v<=BigInt(Number.MAX_SAFE_INTEGER)&&!/[^A-Za-z0-9_-]/.test(id));
  const k=provider.resolve(c,id,Number(v));
  let part;
  try{
   const d=createDecipheriv('aes-256-gcm',k.key,b.subarray(end,end+12));
   d.setAAD(aad(c,b.subarray(0,end)));d.setAuthTag(b.subarray(end+12,end+28));
   part=d.update(b.subarray(end+28));
   return Buffer.concat([part,d.final()]);
  }finally{if(part)part.fill(0);k.key.fill(0);}
 }
 });
}
