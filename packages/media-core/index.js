import { encryptBytes, decryptBytes } from '@nikitiniu5-21/security-core';

// Byte envelope only. Caller must authorize the object and validate the decoded image.
export function sealMedia(bytes, options) {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) throw new TypeError('Empty or invalid media');
  return encryptBytes(bytes, options);
}
export function openMedia(envelope, options) {
  return decryptBytes(envelope, options);
}
