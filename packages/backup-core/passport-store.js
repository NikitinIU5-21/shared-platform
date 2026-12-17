import {constants,lstatSync,realpathSync,openSync,fstatSync,readSync,writeSync,fchmodSync,fsyncSync,closeSync,linkSync,unlinkSync,opendirSync} from 'node:fs';
import {isAbsolute,resolve,join} from 'node:path';
import {createHash,randomBytes} from 'node:crypto';
const MAX_BYTES=16384,MAX_SCAN=20000;
const id=(v,max)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const invalid=()=>{throw Error('Invalid passport storage input');};
function scope(v,exact=true){
  if(!id(v?.applicationId,256)||!id(v.environment,128)||(exact&&!hex(v.backupId)))invalid();
  return exact?{applicationId:v.applicationId,environment:v.environment,backupId:v.backupId}:{applicationId:v.applicationId,environment:v.environment};
}
const prefix=c=>createHash('sha256').update(JSON.stringify(['shared-platform-recovery-passport',c.applicationId,c.environment])).digest('hex')+'-';
const filename=c=>prefix(c)+c.backupId+'.passport';
function validBytes(b){
  if(!Buffer.isBuffer(b)||b.length<35||b.length>MAX_BYTES||!b.subarray(0,4).equals(Buffer.from('SBK1')))return false;
  const n=b[4];return n>=1&&n<=128&&b.length>33+n&&id(b.subarray(5,5+n).toString('latin1'),128);
}
// Opaque ciphertext only. The caller must authenticate using the recovery passport codec.
// Dedicated POSIX UID and trusted immutable root/ancestors are required.
export function createFilesystemPassportStore({rootDir,authorize}={}){
  if(typeof authorize!=='function'||typeof rootDir!=='string'||!isAbsolute(rootDir)||resolve(rootDir)!==rootDir||rootDir==='/'||typeof process.geteuid!=='function'||!['O_NOFOLLOW','O_NONBLOCK','O_DIRECTORY'].every(k=>typeof constants[k]==='number'))invalid();
  const uid=process.geteuid(),root=lstatSync(rootDir);
  function checkRoot(){
    const s=lstatSync(rootDir);
    if(!s.isDirectory()||s.uid!==uid||(s.mode&0o7777)!==0o700||s.dev!==root.dev||s.ino!==root.ino||realpathSync(rootDir)!==rootDir)throw Error('Unsafe passport root');
  }
  checkRoot();
  async function gate(c,actor,action){if(await authorize({...c,actor,action})!==true)throw Error('Passport storage denied');}
  function openRoot(){
    checkRoot();const fd=openSync(rootDir,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
    try{const s=fstatSync(fd);if(s.dev!==root.dev||s.ino!==root.ino)throw Error('Passport root changed');return fd;}catch(e){closeSync(fd);throw e;}
  }
  const safe=s=>s.isFile()&&s.uid===uid&&s.nlink===1&&(s.mode&0o7777)===0o400&&s.size>=35&&s.size<=MAX_BYTES;
  function read(c){
    checkRoot();const path=join(rootDir,filename(c)),before=lstatSync(path);let fd;
    try{
      if(!safe(before))throw Error('Unsafe passport file');
      fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
      const st=fstatSync(fd);
      if(!safe(st)||st.dev!==before.dev||st.ino!==before.ino||st.size!==before.size)throw Error('Passport file changed');
      const buf=Buffer.alloc(st.size+1);let offset=0;
      while(offset<buf.length){const n=readSync(fd,buf,offset,buf.length-offset,null);if(!n)break;offset+=n;}
      const after=fstatSync(fd),current=lstatSync(path);
      if(offset!==st.size||![after,current].every(s=>safe(s)&&s.dev===st.dev&&s.ino===st.ino&&s.size===st.size&&s.mtimeMs===st.mtimeMs&&s.ctimeMs===st.ctimeMs))throw Error('Passport file changed');
      checkRoot();const bytes=buf.subarray(0,st.size);
      if(!validBytes(bytes))throw Error('Invalid passport file');
      return bytes;
    }finally{if(fd!==undefined)closeSync(fd);}
  }
  function publish(c,bytes){
    const path=join(rootDir,filename(c)),temp=join(rootDir,'.passport-tmp-'+randomBytes(16).toString('hex'));
    let dir,fd,created=false,linked=false;
    try{
      dir=openRoot();
      try{
        lstatSync(path);
        if(!read(c).equals(bytes))throw Error('Passport conflict');
        fsyncSync(dir);return 'exists';
      }catch(e){if(e?.code!=='ENOENT')throw e;}
      fd=openSync(temp,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);created=true;
      let offset=0;
      while(offset<bytes.length){const n=writeSync(fd,bytes,offset,bytes.length-offset);if(n<=0)throw Error('Passport write failed');offset+=n;}
      fchmodSync(fd,0o400);const st=fstatSync(fd);
      if(!safe(st)||st.size!==bytes.length)throw Error('Unsafe temporary passport');
      fsyncSync(fd);closeSync(fd);fd=undefined;checkRoot();
      try{linkSync(temp,path);linked=true;}catch(e){if(e?.code!=='EEXIST')throw e;}
      unlinkSync(temp);created=false;fsyncSync(dir);checkRoot();
      const final=lstatSync(path);
      if(linked&&(final.dev!==st.dev||final.ino!==st.ino))throw Error('Passport publication changed');
      if(!read(c).equals(bytes))throw Error('Passport conflict');
      return linked?'stored':'exists';
    }catch{throw Error(linked?'Passport publication uncertain':'Passport storage write failed');}
    finally{
      if(fd!==undefined)closeSync(fd);
      try{if(created){checkRoot();unlinkSync(temp);if(dir!==undefined)fsyncSync(dir);}}
      finally{if(dir!==undefined)closeSync(dir);}
    }
  }
  return Object.freeze({
    async put(v={}){
      const c=scope(v);if(!validBytes(v.bytes))invalid();
      const bytes=Buffer.from(v.bytes);await gate(c,v.actor,'backup_passport_store');
      const status=publish(c,bytes);
      await gate(c,v.actor,'backup_passport_store');
      return status;
    },
    async get(v={}){
      const c=scope(v);await gate(c,v.actor,'backup_passport_fetch');
      let bytes;try{bytes=read(c);}catch{throw Error('Passport unavailable');}
      await gate(c,v.actor,'backup_passport_fetch');return bytes;
    },
    async list(v={}){
      const c=scope(v,false),after=v.after??null,limit=v.limit??25;
      if((after!==null&&!hex(after))||!Number.isInteger(limit)||limit<1||limit>100)invalid();
      await gate(c,v.actor,'backup_passport_list');checkRoot();
      const p=prefix(c),ids=[];let scanned=0;
      const dir=opendirSync(rootDir);
      try{
        for(let entry;(entry=dir.readSync())!==null;){
          if(++scanned>MAX_SCAN)throw Error('Passport scan limit exceeded');
          if(!entry.name.startsWith(p)||!entry.name.endsWith('.passport'))continue;
          const backupId=entry.name.slice(p.length,-9);
          if(!hex(backupId)||(after!==null&&backupId<=after)||!entry.isFile())continue;
          ids.push(backupId);
        }
      }finally{dir.closeSync();}
      checkRoot();ids.sort();const items=ids.slice(0,limit);
      await gate(c,v.actor,'backup_passport_list');
      return {backupIds:items,nextAfter:ids.length>limit?items.at(-1):null,coverage:'unverified-filenames',restoreVerified:false};
    }
  });
}
