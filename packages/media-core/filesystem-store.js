import {constants} from 'node:fs';
import {mkdir,lstat,realpath,open,link,unlink,chmod,rename} from 'node:fs/promises';
import {isAbsolute,resolve,join} from 'node:path';
import {createHash,randomBytes} from 'node:crypto';

const validId=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[\x00-\x20\x7f]/.test(v);
const validObjectId=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v);
const hash=v=>createHash('sha256').update(v,'utf8').digest('hex');
function validBase64(value,expectedLength,maxLength){
  if(typeof value!=='string'||value.length>Math.ceil(maxLength/3)*4+4||!/^[A-Za-z0-9+/]+={0,2}$/.test(value))return false;
  const bytes=Buffer.from(value,'base64');
  return bytes.toString('base64')===value&&bytes.length<=maxLength&&(expectedLength===null||bytes.length===expectedLength);
}
function validEnvelope(value,maxBytes){
  if(!value||typeof value!=='object'||Array.isArray(value))return false;
  const keys=Object.keys(value).sort();
  return keys.length===5&&keys.join(',')==='data,iv,keyId,tag,version'&&value.version===1&&validId(value.keyId)&&value.keyId.length<=128&&
    validBase64(value.iv,12,12)&&validBase64(value.tag,16,16)&&validBase64(value.data,null,maxBytes)&&Buffer.from(value.data,'base64').length>0;
}
function regularDirectory(stat){return stat.isDirectory()&&!stat.isSymbolicLink();}
export function createFilesystemMediaObjectStore({rootDir,maxObjectBytes=15*1024*1024}={}){
  if(typeof rootDir!=='string'||!rootDir||!isAbsolute(rootDir)||!Number.isSafeInteger(maxObjectBytes)||maxObjectBytes<1024||maxObjectBytes>64*1024*1024)
    throw new TypeError('Invalid private media storage configuration');
  const root=resolve(rootDir);
  let readyPromise;
  async function ensureRoot(){
    if(!readyPromise)readyPromise=(async()=>{
      await mkdir(root,{recursive:true,mode:0o700});
      const stat=await lstat(root);
      if(!regularDirectory(stat))throw new Error('Private media root must be a real directory');
      const actual=await realpath(root);
      if(actual!==root)throw new Error('Private media root must not resolve through a symlink');
      await chmod(root,0o700);
    })();
    return readyPromise;
  }
  async function directory(applicationId){
    if(!validId(applicationId))throw new TypeError('Invalid application ID');
    await ensureRoot();
    const appHash=hash(applicationId);
    const parent=join(root,appHash.slice(0,2));
    const dir=join(parent,appHash);
    await mkdir(dir,{recursive:true,mode:0o700});
    for(const path of [parent,dir]){
      const stat=await lstat(path);
      if(!regularDirectory(stat)||await realpath(path)!==path)throw new Error('Private media path is not a real directory');
      await chmod(path,0o700);
    }
    return dir;
  }
  function targetPath(dir,objectId){
    if(!validObjectId(objectId))throw new TypeError('Invalid media object ID');
    return join(dir,hash(objectId)+'.json');
  }
  async function write({applicationId,objectId,envelope},replace){
      const dir=await directory(applicationId),target=targetPath(dir,objectId);
      if(!validEnvelope(envelope,maxObjectBytes))throw new TypeError('Invalid encrypted media envelope');
      const payload=Buffer.from(JSON.stringify(envelope),'utf8');
      if(payload.length>maxObjectBytes)throw new TypeError('Encrypted media object is too large');
      const temporary=join(dir,'.tmp-'+randomBytes(16).toString('hex'));
      let handle;
      try{
        handle=await open(temporary,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
        await handle.writeFile(payload);
        await handle.sync();
        await handle.close();handle=null;
        if(replace){
          const stat=await lstat(target);if(!stat.isFile()||stat.isSymbolicLink())throw new Error('Invalid replacement target');
          await rename(temporary,target);
          const d=await open(dir,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);try{await d.sync();}finally{await d.close();}
          return true;
        }
        try{await link(temporary,target);return true;}
        catch(error){if(error?.code==='EEXIST')return false;throw error;}
      }finally{
        if(handle)await handle.close().catch(()=>{});
        await unlink(temporary).catch(error=>{if(error?.code!=='ENOENT')throw error;});
      }
  }
  return Object.freeze({
    async put(input={}){return write(input,false);},
    async replace(input={}){return write(input,true);},
    async get({applicationId,objectId}={}){
      const dir=await directory(applicationId),target=targetPath(dir,objectId);
      let handle;
      try{
        handle=await open(target,constants.O_RDONLY|constants.O_NOFOLLOW);
        const stat=await handle.stat();
        if(!stat.isFile()||stat.size<2||stat.size>maxObjectBytes)throw new Error('Stored media object is invalid');
        const bytes=await handle.readFile();
        let value;
        try{value=JSON.parse(bytes.toString('utf8'));}catch{throw new Error('Stored media envelope is invalid');}
        if(!validEnvelope(value,maxObjectBytes))throw new Error('Stored media envelope is invalid');
        return value;
      }catch(error){if(error?.code==='ENOENT')return null;throw error;}
      finally{if(handle)await handle.close();}
    },
    async delete({applicationId,objectId}={}){
      const dir=await directory(applicationId),target=targetPath(dir,objectId);
      try{await unlink(target);return true;}
      catch(error){if(error?.code==='ENOENT')return true;throw error;}
    }
  });
}
