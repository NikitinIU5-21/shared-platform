import {createHash, randomBytes} from 'node:crypto';
import {MAX_BACKUP_CHUNK_BYTES as limit} from './index.js';

const digest = value => createHash('sha256').update(value).digest('hex');
const hex = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const id = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max && !/[^\x21-\x7e]/.test(v);
function check(ok) {
  if (!ok) throw Error('Invalid remote backup object');
}
function location(v) {
  check(id(v?.applicationId,256) && id(v.environment,128) && hex(v.backupId) && hex(v.objectId));
  check(Number.isInteger(v.size) && v.size > 0 && v.size <= limit);
  return digest(JSON.stringify([v.applicationId,v.environment,v.backupId,v.objectId])) + '.chunk';
}
function storage(read, create) {
  async function get(input) {
    const v = {...input}, key = location(v);
    check(Number.isInteger(v.maxBytes) && v.maxBytes >= v.size && v.maxBytes <= limit);
    const bytes = await read(key,v.size);
    check(Buffer.isBuffer(bytes) && bytes.length === v.size && digest(bytes) === v.objectId);
    return bytes;
  }
  async function put(input) {
    const v = {...input}, key = location(v);
    check(Buffer.isBuffer(v.bytes) && v.bytes.length === v.size);
    const bytes = Buffer.from(v.bytes);
    check(digest(bytes) === v.objectId);
    if (await create(key,bytes)) return 'stored';
    // Never accept a collision solely on the transport's status code.
    check((await get({...v,maxBytes:v.size})).equals(bytes));
    return 'exists';
  }
  return Object.freeze({get,put});
}

// Inject a configured AWS SDK v3 client and command constructors from the host.
export function createS3BackupStorage({client,PutObjectCommand,GetObjectCommand,bucket,prefix='backups',timeoutMs=30000}={}) {
  check(typeof client?.send === 'function' && typeof PutObjectCommand === 'function' && typeof GetObjectCommand === 'function');
  check(typeof bucket === 'string' && /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket) && !bucket.includes('..'));
  check(typeof prefix === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(prefix));
  check(Number.isInteger(timeoutMs) && timeoutMs >= 1000 && timeoutMs <= 120000);
  const object = key => ({Bucket:bucket,Key:prefix+'/'+key});
  async function read(key,size) {
    const {Body,ContentLength} = await client.send(new GetObjectCommand(object(key)),{abortSignal:AbortSignal.timeout(timeoutMs)});
    try {
      check(ContentLength === size && typeof Body?.[Symbol.asyncIterator] === 'function');
      const result = Buffer.alloc(size);
      let offset = 0;
      for await (const chunk of Body) {
        check(chunk instanceof Uint8Array && chunk.length <= size-offset);
        result.set(chunk,offset);
        offset += chunk.length;
      }
      check(offset === size);
      return result;
    } finally { Body?.destroy?.(); }
  }
  async function create(key,bytes) {
    try {
      await client.send(new PutObjectCommand({...object(key),IfNoneMatch:'*',Body:bytes,ContentLength:bytes.length}),
        {abortSignal:AbortSignal.timeout(timeoutMs)});
      return true;
    } catch (error) {
      if (error?.$metadata?.httpStatusCode === 412) return false;
      throw error;
    }
  }
  return storage(read,create);
}

// Host owns the authenticated ssh2 SFTP channel, its deadlines and reconnects.
export function createSftpBackupStorage({sftp,rootDir}={}) {
  check(typeof rootDir === 'string' && rootDir.length <= 512 && /^(?:\/[a-zA-Z0-9_-]+)+$/.test(rootDir));
  check(['open','close','read','write','lstat','unlink','ext_openssh_hardlink'].every(k => typeof sftp?.[k] === 'function'));
  const call = (method,...args) => new Promise((resolve,reject) => {
    sftp[method](...args,(err,value) => err ? reject(err) : resolve(value));
  });
  async function read(key,size) {
    const path = rootDir+'/'+key;
    const stat = await call('lstat',path);
    check(stat.isFile() && stat.size === size);
    const handle = await call('open',path,'r');
    try {
      const result = Buffer.alloc(size+1);
      let offset = 0;
      while (offset <= size) {
        const n = await call('read',handle,result,offset,Math.min(32768,size+1-offset),offset);
        check(Number.isInteger(n) && n >= 0 && n <= size+1-offset);
        if (!n) break;
        offset += n;
      }
      check(offset === size);
      return result.subarray(0,size);
    } finally { await call('close',handle); }
  }
  async function create(key,bytes) {
    const temp = rootDir+'/.upload-'+randomBytes(24).toString('hex');
    const handle = await call('open',temp,'wx',{mode:0o600});
    try {
      try {
        for (let i=0;i<bytes.length;i+=32768)
          await call('write',handle,bytes,i,Math.min(32768,bytes.length-i),i);
      } finally { await call('close',handle); }
      try {
        await call('ext_openssh_hardlink',temp,rootDir+'/'+key);
        return true;
      } catch (error) {
        // SFTP v3 reports link collisions as generic FAILURE. Verify final bytes.
        if (error?.code === 4 || error?.code === 11) return false;
        throw error;
      }
    } finally { await call('unlink',temp); }
  }
  return storage(read,create);
}
