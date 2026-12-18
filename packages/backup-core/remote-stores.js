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
export function createS3BackupStorage(options) { return s3(options,false); }
export function createS3BackupRemover(options) { return s3(options,true); }

function s3({client,PutObjectCommand,GetObjectCommand,DeleteObjectCommand,bucket,prefix='backups',timeoutMs=30000,
  unversionedConditionalDelete=false}={},removal) {
  check(typeof client?.send === 'function' && typeof (removal ? DeleteObjectCommand : PutObjectCommand) === 'function' && typeof GetObjectCommand === 'function');
  check(typeof bucket === 'string' && /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket) && !bucket.includes('..'));
  check(typeof prefix === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(prefix));
  check(Number.isInteger(timeoutMs) && timeoutMs >= 1000 && timeoutMs <= 120000);
  const object = key => ({Bucket:bucket,Key:prefix+'/'+key});
  const getObject = key => client.send(new GetObjectCommand(object(key)),{abortSignal:AbortSignal.timeout(timeoutMs)});
  async function read(key,size) {
    return consume(await getObject(key),size);
  }
  async function consume({Body,ContentLength},size) {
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
  if (removal) {
    check(unversionedConditionalDelete === true);
    async function lookup(key) {
      try { return await getObject(key); }
      catch (err) {
        if (err?.name === 'NoSuchKey' && err.$metadata?.httpStatusCode === 404) return null;
        throw err;
      }
    }
    return Object.freeze({async removeVerified(input) {
      const v = {...input}, key = location(v);
      const response = await lookup(key);
      if (!response) return 'absent';
      const bytes = await consume(response,v.size);
      const tag = response.ETag;
      check(digest(bytes) === v.objectId && response.VersionId === undefined);
      check(typeof tag === 'string' && /^"[a-zA-Z0-9._-]{1,256}"$/.test(tag));
      const command = new DeleteObjectCommand({...object(key),IfMatch:tag});
      // Reject SDK versions that drop the conditional header during serialization.
      command.middlewareStack.add(next=>async args=>{
        check(args.request.headers['if-match'] === tag);
        return next(args);
      },{step:'finalizeRequest',priority:'high',name:'requireRetentionIfMatch'});
      await client.send(command,{abortSignal:AbortSignal.timeout(timeoutMs)});
      const after = await lookup(key);
      after?.Body?.destroy?.();
      check(after === null);
      return 'removed';
    }});
  }
  return storage(read,create);
}

// Host owns the authenticated ssh2 SFTP channel, its deadlines and reconnects.
export function createSftpBackupStorage(options) { return ssh(options,false); }
export function createSftpBackupRemover(options) { return ssh(options,true); }

function ssh({sftp,rootDir,exclusiveAccess=false}={},removal) {
  check(typeof rootDir === 'string' && rootDir.length <= 512 && /^(?:\/[a-zA-Z0-9_-]+)+$/.test(rootDir));
  check(['open','close','read','lstat','unlink',...(removal?['realpath']:['write','ext_openssh_hardlink'])].every(k => typeof sftp?.[k] === 'function'));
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
  if (removal) {
    // SFTP unlink is path-based. Host must serialize all writers with maintenance.
    check(exclusiveAccess === true);
    async function root() {
      check(await call('realpath',rootDir) === rootDir);
      check((await call('lstat',rootDir)).isDirectory());
    }
    async function lookup(path) {
      try { return await call('lstat',path); }
      catch (err) {
        if (err?.code !== 2) throw err;
        await root();
        return null;
      }
    }
    return Object.freeze({async removeVerified(input) {
      const v = {...input}, key = location(v), path = rootDir+'/'+key;
      await root();
      const before = await lookup(path);
      if (!before) return 'absent';
      check(before.isFile() && before.size === v.size);
      check(digest(await read(key,v.size)) === v.objectId);
      await root();
      const after = await call('lstat',path);
      check(after.isFile() && ['size','mtime','mode','uid','gid'].every(k=>before[k]===after[k]));
      await call('unlink',path);
      check(await lookup(path) === null);
      return 'removed';
    }});
  }
  return storage(read,create);
}
