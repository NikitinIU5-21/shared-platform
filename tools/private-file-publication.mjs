import {constants, lstatSync, realpathSync, openSync, fstatSync, writeSync, fchmodSync, fsyncSync, closeSync, linkSync, unlinkSync} from 'node:fs';
import {isAbsolute,resolve,join} from 'node:path';
import {randomBytes} from 'node:crypto';

// Trusted offline caller only. Caller owns and wipes the input buffer.
export function publishPrivateFile({rootDir,filename,bytes}={}){
  if(typeof filename!=='string'||!/^[a-f0-9]{64}\.(?:key|backup)$/.test(filename)||!Buffer.isBuffer(bytes)||bytes.length!==(filename.endsWith('.key')?32:64)||typeof rootDir!=='string'||!isAbsolute(rootDir)||resolve(rootDir)!==rootDir||rootDir==='/'||typeof process.geteuid!=='function'||typeof constants.O_NOFOLLOW!=='number'||typeof constants.O_DIRECTORY!=='number')throw new Error('Invalid provisioning configuration');
  const uid=process.geteuid();
  const root=lstatSync(rootDir);
  if(!root.isDirectory()||root.uid!==uid||(root.mode&0o7777)!==0o700||realpathSync(rootDir)!==rootDir)throw new Error('Unsafe provisioning directory');
  const checkRoot=()=>{
    const s=lstatSync(rootDir);
    if(!s.isDirectory()||s.uid!==uid||(s.mode&0o7777)!==0o700||s.dev!==root.dev||s.ino!==root.ino||realpathSync(rootDir)!==rootDir)throw new Error('Unsafe provisioning directory');
  };
  const target=join(rootDir,filename);
  const temp=join(rootDir,'.provision-'+randomBytes(16).toString('hex'));
  let fd,dir,created=false,linked=false;
  try{
    dir=openSync(rootDir,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
    const ds=fstatSync(dir);if(ds.dev!==root.dev||ds.ino!==root.ino)throw new Error('Unsafe provisioning directory');
    checkRoot();
    // Never open an existing key for writing. Atomic hard link is the no-replace publication step.
    fd=openSync(temp,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);created=true;
    let offset=0;
    while(offset<bytes.length){const n=writeSync(fd,bytes,offset,bytes.length-offset);if(n<=0)throw new Error('Key write failed');offset+=n;}
    fchmodSync(fd,0o400);
    const st=fstatSync(fd);
    if(!st.isFile()||st.uid!==uid||st.size!==bytes.length||st.nlink!==1||(st.mode&0o7777)!==0o400)throw new Error('Invalid provisioned key');
    fsyncSync(fd);closeSync(fd);fd=undefined;
    checkRoot();
    try{linkSync(temp,target);}catch(e){if(e?.code==='EEXIST')throw new Error('Key ID already exists');throw e;}
    linked=true;
    unlinkSync(temp);created=false;
    fsyncSync(dir);
    checkRoot();
    const final=lstatSync(target);
    if(final.dev!==st.dev||final.ino!==st.ino||final.uid!==uid||!final.isFile()||final.nlink!==1||final.size!==bytes.length||(final.mode&0o7777)!==0o400)throw new Error('Invalid published key');
    return {created:true};
  }catch(e){
    // Once linked, never remove the final name even if a later durability check fails.
    if(linked)throw new Error('Publication uncertain; stop and inspect before retrying');
    if(e?.message==='Key ID already exists')throw e;
    throw new Error('Key provisioning failed');
  }finally{
    if(fd!==undefined)closeSync(fd);
    try{if(created){unlinkSync(temp);if(dir!==undefined)fsyncSync(dir);}}
    finally{if(dir!==undefined)closeSync(dir);}
  }
}
