import {constants, lstatSync, realpathSync, openSync, fstatSync, readSync, closeSync} from 'node:fs';
import {isAbsolute,resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import {lifecycleScope} from './key-lifecycle.js';
const valid=v=>typeof v==='string'&&v.length>=1&&v.length<=128&&!/[^\x21-\x7e]/.test(v);
function name(scope){
  const c=lifecycleScope(scope);if(!valid(scope.keyId))throw new TypeError('Invalid secret scope');
  return createHash('sha256').update(JSON.stringify([c.applicationId,c.environment,c.purpose,scope.keyId]),'utf8').digest('hex')+'.key';
}
// Offline-provisioned 32-byte keys; no write, list, generation or deletion API.
export function createFileSecretResolver({rootDir,scope}={}){
  const c=Object.freeze(lifecycleScope(scope));
  if(typeof rootDir!=='string'||!isAbsolute(rootDir)||typeof process.geteuid!=='function'||typeof constants.O_NOFOLLOW!=='number'||typeof constants.O_NONBLOCK!=='number')throw new TypeError('Invalid private secret directory');
  const root=resolve(rootDir),uid=process.geteuid();
  if(root==='/'||root!==rootDir)throw new TypeError('Expected canonical private secret directory');
  function checkRoot(){
    const s=lstatSync(root);
    if(!s.isDirectory()||s.isSymbolicLink()||s.uid!==uid||(s.mode&0o077)!==0||realpathSync(root)!==root)throw new Error('Unsafe secret directory');
  }
  checkRoot();
  return function resolveKey(input){
    let fd,buf;
    try{
      const s=lifecycleScope(input);
      if(s.applicationId!==c.applicationId||s.environment!==c.environment||s.purpose!==c.purpose)throw new Error('Scope mismatch');
      checkRoot();
      const path=join(root,name(input)),before=lstatSync(path);
      if(!before.isFile()||before.isSymbolicLink()||before.uid!==uid||before.nlink!==1||(before.mode&0o7777)!==0o400||before.size!==32)throw new Error('Unsafe secret file');
      fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
      const stat=fstatSync(fd);
      if(!stat.isFile()||stat.dev!==before.dev||stat.ino!==before.ino||stat.uid!==uid||stat.nlink!==1||(stat.mode&0o7777)!==0o400||stat.size!==32)throw new Error('Unsafe secret file');
      buf=Buffer.alloc(33);let offset=0;
      while(offset<33){const n=readSync(fd,buf,offset,33-offset,null);if(n===0)break;offset+=n;}
      const after=fstatSync(fd);
      if(offset!==32||after.size!==32||after.mtimeMs!==stat.mtimeMs||after.ctimeMs!==stat.ctimeMs||after.nlink!==1)throw new Error('Invalid secret file');
      checkRoot();
      return Buffer.from(buf.subarray(0,32));
    }catch{throw new Error('Encryption key unavailable');}
    finally{buf?.fill(0);if(fd!==undefined)closeSync(fd);}
  };
}
