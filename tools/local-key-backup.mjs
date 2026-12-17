// Trusted offline operator only. Never invoke in an application worker.
import {constants,lstatSync,realpathSync,openSync,fstatSync,readSync,closeSync} from 'node:fs';
import {resolve,isAbsolute,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash,randomBytes,createCipheriv,createDecipheriv,timingSafeEqual} from 'node:crypto';
import {lifecycleScope} from '../packages/security-core/key-lifecycle.js';
import {createFileSecretResolver} from '../packages/security-core/file-secret-resolver.js';
import {publishPrivateFile} from './private-file-publication.mjs';
const valid=v=>typeof v==='string'&&v.length>=1&&v.length<=128&&!/[^\x21-\x7e]/.test(v);
const magic=Buffer.from('SKB1');
const digest=v=>createHash('sha256').update(JSON.stringify(v),'utf8').digest('hex');
function root(path){
  if(typeof path!=='string'||!isAbsolute(path)||resolve(path)!==path||path==='/'||realpathSync(path)!==path)throw Error('Invalid offline directory');
  const st=lstatSync(path);
  if(!st.isDirectory()||st.uid!==process.geteuid()||(st.mode&0o077)!==0)throw Error('Invalid offline directory');
  return st;
}
function readBackup(dir,name){
  const beforeRoot=root(dir),path=join(dir,name);
  const validFile=s=>s.isFile()&&s.uid===process.geteuid()&&s.nlink===1&&(s.mode&0o7777)===0o400&&s.size===64;
  let fd;
  try{
    const before=lstatSync(path);if(!validFile(before))throw Error('Invalid backup');
    fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
    const st=fstatSync(fd);
    if(!validFile(st)||st.ino!==before.ino||st.dev!==before.dev)throw Error('Invalid backup');
    const bytes=Buffer.alloc(65);let n=0;
    while(n<65){const x=readSync(fd,bytes,n,65-n,null);if(x===0)break;n+=x;}
    const after=fstatSync(fd),afterRoot=root(dir);
    if(n!==64||!validFile(after)||after.mtimeMs!==st.mtimeMs||after.ctimeMs!==st.ctimeMs||afterRoot.ino!==beforeRoot.ino||afterRoot.dev!==beforeRoot.dev)throw Error('Invalid backup');
    return bytes.subarray(0,64);
  }finally{if(fd!==undefined)closeSync(fd);}
}
export function localKeyBackup({action,keyRoot,backupRoot,recoveryRoot,scope,keyId,recoveryKeyId}={}){
  const c=lifecycleScope(scope);
  if(!['backup','verify','restore'].includes(action)||!valid(keyId)||!valid(recoveryKeyId)||c.purpose==='key-backup')throw Error('Invalid backup configuration');
  const roots=[keyRoot,backupRoot,recoveryRoot];
  const stats=roots.map(root);
  if(stats.some((s,i)=>stats.some((t,j)=>i!==j&&s.ino===t.ino&&s.dev===t.dev))||roots.some((s,i)=>roots.some((t,j)=>i!==j&&s.startsWith(t+'/'))))throw Error('Separate offline directories required');
  const wrapScope={applicationId:c.applicationId,environment:c.environment,purpose:'key-backup'};
  const identity=['shared-platform-key-backup',1,c.applicationId,c.environment,c.purpose,keyId,recoveryKeyId];
  const aad=Buffer.from(JSON.stringify(identity),'utf8');
  const filename=digest(identity)+'.backup';
  let wrap,key,plain,tail;
  try{
    wrap=createFileSecretResolver({rootDir:recoveryRoot,scope:wrapScope})({...wrapScope,keyId:recoveryKeyId});
    if(action==='backup'){
      key=createFileSecretResolver({rootDir:keyRoot,scope:c})({...c,keyId});
      if(timingSafeEqual(key,wrap))throw Error('Independent recovery key required');
      const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',wrap,iv);
      cipher.setAAD(aad);
      const data=Buffer.concat([cipher.update(key),cipher.final()]);
      return publishPrivateFile({rootDir:backupRoot,filename,bytes:Buffer.concat([magic,iv,cipher.getAuthTag(),data])});
    }
    const blob=readBackup(backupRoot,filename);
    if(!blob.subarray(0,4).equals(magic))throw Error('Invalid backup');
    const decipher=createDecipheriv('aes-256-gcm',wrap,blob.subarray(4,16));
    decipher.setAAD(aad);decipher.setAuthTag(blob.subarray(16,32));
    plain=decipher.update(blob.subarray(32));tail=decipher.final();
    if(plain.length!==32||tail.length!==0||timingSafeEqual(plain,wrap))throw Error('Invalid backup');
    if(action==='verify'){
      key=createFileSecretResolver({rootDir:keyRoot,scope:c})({...c,keyId});
      if(!timingSafeEqual(plain,key))throw Error('Backup does not match local key');
      return {verified:true};
    }
    return publishPrivateFile({rootDir:keyRoot,filename:digest([c.applicationId,c.environment,c.purpose,keyId])+'.key',bytes:plain});
  }catch(e){
    if(['Key ID already exists','Publication uncertain; stop and inspect before retrying'].includes(e?.message))throw e;
    throw Error('Key backup operation failed');
  }finally{wrap?.fill(0);key?.fill(0);plain?.fill(0);tail?.fill(0);}
}
function main(){
  const [action,keyRoot,backupRoot,recoveryRoot,applicationId,environment,purpose,keyId,recoveryKeyId,...extra]=process.argv.slice(2);
  if(!recoveryKeyId||extra.length){console.error('Usage: node tools/local-key-backup.mjs backup|verify|restore KEY_ROOT BACKUP_ROOT RECOVERY_ROOT APP ENV PURPOSE KEY_ID RECOVERY_KEY_ID');process.exitCode=2;return;}
  try{localKeyBackup({action,keyRoot,backupRoot,recoveryRoot,scope:{applicationId,environment,purpose},keyId,recoveryKeyId});console.log(action==='verify'?'Key backup verified':action==='restore'?'Key restored':'Key backup created');}
  catch(e){console.error(['Key ID already exists','Publication uncertain; stop and inspect before retrying'].includes(e?.message)?e.message:'Key backup operation failed');process.exitCode=1;}
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)main();
