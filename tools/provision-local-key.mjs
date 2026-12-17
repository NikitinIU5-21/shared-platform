// Offline maintenance CLI. Never run from a web request or application worker.
import {constants, lstatSync, realpathSync, openSync, fstatSync, writeSync, fchmodSync, fsyncSync, closeSync, linkSync, unlinkSync} from 'node:fs';
import {isAbsolute,resolve,join} from 'node:path';
import {randomBytes,createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {lifecycleScope} from '../packages/security-core/key-lifecycle.js';
const valid=v=>typeof v==='string'&&v.length>=1&&v.length<=128&&!/[^\x21-\x7e]/.test(v);
export function provisionLocalKey({rootDir,scope,keyId}={}){
  const c=lifecycleScope(scope);
  if(!valid(keyId)||typeof rootDir!=='string'||!isAbsolute(rootDir)||resolve(rootDir)!==rootDir||rootDir==='/'||typeof process.geteuid!=='function'||typeof constants.O_NOFOLLOW!=='number'||typeof constants.O_DIRECTORY!=='number')throw new Error('Invalid provisioning configuration');
  const uid=process.geteuid();
  const root=lstatSync(rootDir);
  if(!root.isDirectory()||root.uid!==uid||(root.mode&0o7777)!==0o700||realpathSync(rootDir)!==rootDir)throw new Error('Unsafe provisioning directory');
  const checkRoot=()=>{
    const s=lstatSync(rootDir);
    if(!s.isDirectory()||s.uid!==uid||(s.mode&0o7777)!==0o700||s.dev!==root.dev||s.ino!==root.ino||realpathSync(rootDir)!==rootDir)throw new Error('Unsafe provisioning directory');
  };
  const target=join(rootDir,createHash('sha256').update(JSON.stringify([c.applicationId,c.environment,c.purpose,keyId]),'utf8').digest('hex')+'.key');
  const temp=join(rootDir,'.provision-'+randomBytes(16).toString('hex'));
  let fd,dir,created=false,linked=false,key;
  try{
    dir=openSync(rootDir,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
    const ds=fstatSync(dir);if(ds.dev!==root.dev||ds.ino!==root.ino)throw new Error('Unsafe provisioning directory');
    checkRoot();
    // Never open an existing key for writing. Atomic hard link is the no-replace publication step.
    fd=openSync(temp,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);created=true;
    key=randomBytes(32);
    let offset=0;
    while(offset<key.length){const n=writeSync(fd,key,offset,key.length-offset);if(n<=0)throw new Error('Key write failed');offset+=n;}
    fchmodSync(fd,0o400);
    const st=fstatSync(fd);
    if(!st.isFile()||st.uid!==uid||st.size!==32||st.nlink!==1||(st.mode&0o7777)!==0o400)throw new Error('Invalid provisioned key');
    fsyncSync(fd);closeSync(fd);fd=undefined;
    checkRoot();
    try{linkSync(temp,target);}catch(e){if(e?.code==='EEXIST')throw new Error('Key ID already exists');throw e;}
    linked=true;
    unlinkSync(temp);created=false;
    fsyncSync(dir);
    checkRoot();
    const final=lstatSync(target);
    if(final.dev!==st.dev||final.ino!==st.ino||final.uid!==uid||!final.isFile()||final.nlink!==1||final.size!==32||(final.mode&0o7777)!==0o400)throw new Error('Invalid published key');
    return {created:true};
  }catch(e){
    // Once linked, never remove the final name even if a later durability check fails.
    if(linked)throw new Error('Publication uncertain; stop and inspect before retrying');
    if(e?.message==='Key ID already exists')throw e;
    throw new Error('Key provisioning failed');
  }finally{
    key?.fill(0);
    if(fd!==undefined)closeSync(fd);
    try{if(created){unlinkSync(temp);if(dir!==undefined)fsyncSync(dir);}}
    finally{if(dir!==undefined)closeSync(dir);}
  }
}
function main(){
  const [rootDir,applicationId,environment,purpose,keyId,...extra]=process.argv.slice(2);
  if(!keyId||extra.length){
    console.error('Usage: node tools/provision-local-key.mjs ROOT APP ENV PURPOSE KEY_ID');process.exitCode=2;return;
  }
  try{
    provisionLocalKey({rootDir,scope:{applicationId,environment,purpose},keyId});
    console.log('Key provisioned');
  }catch(e){
    const safe=['Key ID already exists','Publication uncertain; stop and inspect before retrying'];
    console.error(safe.includes(e?.message)?e.message:'Key provisioning failed');process.exitCode=1;
  }
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)main();
