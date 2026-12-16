import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

export const MAX_BYTES = 10 * 1024 * 1024;
function requireKey(key) {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new TypeError('Expected 32-byte key');
}
function aad(context, keyId) {
  const validId=(value,max)=>typeof value==='string'&&value.length>=1&&value.length<=max&&/^[\x21-\x7e]+$/.test(value);
  if (!context || !['applicationId','ownerId','objectId'].every(k => validId(context[k],256))) throw new TypeError('Invalid context');
  if (!validId(keyId,128)) throw new TypeError('Invalid key ID');
  return Buffer.from(JSON.stringify([1, keyId, context.applicationId, context.ownerId, context.objectId]));
}
function decode(s, max, exact) {
  if (typeof s !== 'string' || s.length > Math.ceil(max / 3) * 4) throw new TypeError('Invalid envelope');
  const bytes = Buffer.from(s, 'base64');
  if (bytes.toString('base64') !== s || bytes.length > max || (exact && bytes.length !== exact)) throw new TypeError('Invalid envelope');
  return bytes;
}
export function encryptBytes(bytes, {key, keyId, context}) {
  requireKey(key);
  if (!Buffer.isBuffer(bytes) || bytes.length > MAX_BYTES) throw new TypeError('Invalid input size');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv, {authTagLength: 16});
  cipher.setAAD(aad(context, keyId));
  const data = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return {version: 1, keyId, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64')};
}
export function decryptBytes(envelope, {key, keyId, context}) {
  requireKey(key);
  if (!envelope || envelope.version !== 1 || envelope.keyId !== keyId) throw new TypeError('Invalid envelope version or key ID');
  const decipher = createDecipheriv('aes-256-gcm', key, decode(envelope.iv,12,12), {authTagLength:16});
  decipher.setAAD(aad(context, keyId));
  decipher.setAuthTag(decode(envelope.tag,16,16));
  return Buffer.concat([decipher.update(decode(envelope.data,MAX_BYTES)), decipher.final()]);
}
