import { randomBytes, scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
const derive = promisify(scrypt);
const options = {N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024};
const prefix = 'scrypt-v1';
function validPassword(password) {
  return typeof password === 'string' && password.length > 0 && Buffer.byteLength(password) <= 1024;
}
export async function hashPassword(password) {
  if (!validPassword(password)) throw new TypeError('Invalid password');
  const salt = randomBytes(16);
  const hash = await derive(password, salt, 32, options);
  return [prefix, salt.toString('hex'), hash.toString('hex')].join('$');
}
export async function verifyPassword(password, record) {
  if (!validPassword(password) || typeof record !== 'string' || record.length !== 107) return false;
  const [algorithm, salt, hash, extra] = record.split('$');
  if (extra !== undefined || algorithm !== prefix || !/^[a-f0-9]{32}$/.test(salt ?? '') || !/^[a-f0-9]{64}$/.test(hash ?? '')) return false;
  const actual = await derive(password, Buffer.from(salt,'hex'), 32, options);
  return timingSafeEqual(actual, Buffer.from(hash,'hex'));
}
export function sessionTokenDigest(token) {
  if (typeof token !== 'string' || token.length !== 64 || !/^[a-f0-9]{64}$/.test(token)) throw new TypeError('Invalid token');
  return createHash('sha256').update(token,'ascii').digest('hex');
}
export function createSessionToken() {
  const token = randomBytes(32).toString('hex');
  return {token, digest: sessionTokenDigest(token)};
}
