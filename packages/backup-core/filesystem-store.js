import {constants,lstatSync,realpathSync,openSync,fstatSync,readSync,writeSync,fchmodSync,fsyncSync,closeSync,linkSync,unlinkSync} from 'node:fs';
import {isAbsolute,resolve,join} from 'node:path';
import {createHash,randomBytes} from 'node:crypto';
import {MAX_BACKUP_CHUNK_BYTES} from './index.js';
const id=(v,max)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const digest=v=>createHash('sha256').update(v).digest('hex');
function location(v){
  if(!id(v?.applicationId,256)||!id(v.environment,128)||!hex(v.backupId)||!hex(v.objectId)||!Number.isInteger(v.size)||v.size<1||v.size>MAX_BACKUP_CHUNK_BYTES)throw Error('Invalid backup location');
  return digest(JSON.stringify([v.applicationId,v.environment,v.backupId,v.objectId]))+'.chunk';
}
// Trusted POSIX filesystem and dedicated service UID; not a sandbox against same-UID writers.
export function createFilesystemBackupStorage(options){
  return filesystem(options,false);
}
// Supply only to the privileged retention worker.
export function createFilesystemBackupRemover(options){
  return filesystem(options,true);
}
function filesystem({rootDir}={},remover){
  if(typeof rootDir!=='string'||!isAbsolute(rootDir)||resolve(rootDir)!==rootDir||rootDir==='/'||typeof process.geteuid!=='function'||!['O_NOFOLLOW','O_NONBLOCK','O_DIRECTORY'].every(k=>typeof constants[k]==='number'))throw Error('Invalid backup root');
  const uid=process.geteuid(),root=lstatSync(rootDir);
  const checkRoot=()=>{
    const s=lstatSync(rootDir);
    if(!s.isDirectory()||s.uid!==uid||(s.mode&0o7777)!==0o700||s.dev!==root.dev||s.ino!==root.ino||realpathSync(rootDir)!==rootDir)throw Error('Unsafe backup root');
  };
  checkRoot();
  const openRoot=()=>{
    checkRoot();const fd=openSync(rootDir,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
    try{const s=fstatSync(fd);if(s.dev!==root.dev||s.ino!==root.ino)throw Error('Backup root changed');return fd;}catch(e){closeSync(fd);throw e;}
  };
  const safe=(s,size)=>s.isFile()&&s.uid===uid&&s.nlink===1&&(s.mode&0o7777)===0o400&&s.size===size;
  function get(v){
    const name=location(v);
    if(!Number.isInteger(v.maxBytes)||v.maxBytes<v.size||v.maxBytes>MAX_BACKUP_CHUNK_BYTES)throw Error('Invalid backup read bound');
    let fd;
    try{
      checkRoot();const path=join(rootDir,name),before=lstatSync(path);
      if(!safe(before,v.size))throw Error('Unsafe backup object');
      fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
      const st=fstatSync(fd);
      if(!safe(st,v.size)||st.dev!==before.dev||st.ino!==before.ino)throw Error('Backup object changed');
      const buf=Buffer.alloc(v.size+1);
      let offset=0;
      while(offset<buf.length){const n=readSync(fd,buf,offset,buf.length-offset,null);if(n===0)break;offset+=n;}
      const after=fstatSync(fd),current=lstatSync(path);
      if(offset!==v.size||!safe(after,v.size)||!safe(current,v.size)||current.dev!==st.dev||current.ino!==st.ino||after.mtimeMs!==st.mtimeMs||after.ctimeMs!==st.ctimeMs||current.mtimeMs!==st.mtimeMs||current.ctimeMs!==st.ctimeMs)throw Error('Backup object changed');
      checkRoot();const bytes=buf.subarray(0,v.size);
      if(digest(bytes)!==v.objectId)throw Error('Backup object corrupt');
      return bytes;
    }catch{throw Error('Backup object unavailable');}
    finally{if(fd!==undefined)closeSync(fd);}
  }
  function put(v){
    const name=location(v);
    if(!Buffer.isBuffer(v.bytes)||v.bytes.length!==v.size||digest(v.bytes)!==v.objectId)throw Error('Invalid backup bytes');
    const path=join(rootDir,name),temp=join(rootDir,'.tmp-'+randomBytes(16).toString('hex'));
    let dir,fd,created=false,linked=false;
    try{
      dir=openRoot();
      // Existing object must be identical and safe; never open it for writing.
      try{lstatSync(path);get({...v,maxBytes:v.size});fsyncSync(dir);return 'exists';}
      catch(e){if(e?.code!=='ENOENT')throw e;}
      fd=openSync(temp,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);created=true;
      let offset=0;while(offset<v.size){const n=writeSync(fd,v.bytes,offset,v.size-offset);if(n<=0)throw Error('Backup write failed');offset+=n;}
      fchmodSync(fd,0o400);const st=fstatSync(fd);
      if(!safe(st,v.size))throw Error('Unsafe temporary backup object');
      fsyncSync(fd);closeSync(fd);fd=undefined;checkRoot();
      try{linkSync(temp,path);linked=true;}catch(e){if(e?.code!=='EEXIST')throw e;}
      unlinkSync(temp);created=false;fsyncSync(dir);
      checkRoot();
      const final=lstatSync(path);
      if(linked&&(final.dev!==st.dev||final.ino!==st.ino))throw Error('Published object changed');
      get({...v,maxBytes:v.size});
      return linked?'stored':'exists';
    }catch{throw Error(linked?'Backup publication uncertain':'Backup storage write failed');}
    finally{
      if(fd!==undefined)closeSync(fd);
      try{if(created){checkRoot();unlinkSync(temp);if(dir!==undefined)fsyncSync(dir);}}
      finally{if(dir!==undefined)closeSync(dir);}
    }
  }
  function removeVerified(input){
    const v={...input},path=join(rootDir,location(v));
    const dir=openRoot();
    try{
      let before;
      try{before=lstatSync(path);}
      catch(error){
        if(error.code!=='ENOENT')throw error;
        checkRoot();fsyncSync(dir);
        return 'absent';
      }
      get({...v,maxBytes:v.size});
      checkRoot();
      const after=lstatSync(path);
      if(!safe(after,v.size)||after.dev!==before.dev||after.ino!==before.ino)throw Error('Backup object changed');
      unlinkSync(path);
      fsyncSync(dir);
      return 'removed';
    }finally{closeSync(dir);}
  }
  return remover?Object.freeze({removeVerified}):Object.freeze({put,get});
}
