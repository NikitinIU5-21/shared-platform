import {createHash} from 'node:crypto';
import {lstat,realpath,opendir} from 'node:fs/promises';
import {resolve,join,isAbsolute} from 'node:path';
const id=(v,max=256)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
const hash=v=>createHash('sha256').update(v,'utf8').digest('hex');
// Internal diagnostics only. Host owns checkpoint storage and a continuous maintenance fence.
export function createPagedMediaInventory({rootDir,applicationId,listPage,inspect,authorize,canMaintain}={}){
  if(typeof rootDir!=='string'||!isAbsolute(rootDir)||!id(applicationId)||![listPage,inspect,authorize,canMaintain].every(f=>typeof f==='function'))throw new TypeError('Invalid paged inventory configuration');
  const root=resolve(rootDir),appHash=hash(applicationId),parent=join(root,appHash.slice(0,2)),dir=join(parent,appHash);
  async function gate({keyId,actor}){
    if(!id(keyId,128))throw new TypeError('Invalid inventory key');
    const scope={applicationId,keyId,actor,action:'media_inventory'};
    if(await authorize({...scope})!==true||await canMaintain({...scope})!==true)throw new Error('Media inventory denied');
  }
  async function directory(path,optional=false){
    let s;try{s=await lstat(path);}catch(e){if(optional&&e?.code==='ENOENT')return false;throw e;}
    if(!s.isDirectory()||s.isSymbolicLink()||await realpath(path)!==path)throw new Error('Unsafe inventory directory');
    return true;
  }
  async function present(){await directory(root);return await directory(parent,true)&&await directory(dir,true);}
  return Object.freeze({
    async metadataPage({keyId,actor,after=null,limit=50}={}){
      if((after!==null&&!uuid(after))||!Number.isInteger(limit)||limit<1||limit>200)throw new TypeError('Invalid inventory page');
      await gate({keyId,actor});
      const ids=await listPage({applicationId,after,limit:limit+1});
      if(!Array.isArray(ids)||ids.length>limit+1||ids.some((v,i)=>!uuid(v)||(i?v<=ids[i-1]:after!==null&&v<=after)))throw new Error('Invalid metadata page');
      const available=await present(),page=ids.slice(0,limit);
      const counts={metadata:page.length,matched:0,missing:0,verified:0,pending:0,failed:0,usesKey:0};
      for(const objectId of page){
        await gate({keyId,actor});
        let stat;
        if(available){try{stat=await lstat(join(dir,hash(objectId)+'.json'));}catch(e){if(e?.code!=='ENOENT')throw e;}}
        if(!stat?.isFile()||stat.isSymbolicLink()){counts.missing++;continue;}
        counts.matched++;
        const value=await inspect({objectId,keyId,actor});
        if(value?.verified===true&&typeof value.usesKey==='boolean'&&['verified','pending'].includes(value.status)){
          counts.verified++;if(value.status==='pending')counts.pending++;if(value.usesKey)counts.usesKey++;
        }else counts.failed++;
      }
      await gate({keyId,actor});
      return {counts,nextAfter:ids.length>limit?page.at(-1):null,done:ids.length<=limit,retirementAuthorized:false};
    },
    async filesystemSummary({keyId,actor}={}){
      await gate({keyId,actor});
      const counts={files:0,temporary:0,unexpected:0};
      if(await present()){
        let n=0;
        for await(const entry of await opendir(dir)){
          if(++n%256===0)await gate({keyId,actor});
          if(!Number.isSafeInteger(n))throw new Error('Inventory count overflow');
          if(!entry.isFile()||entry.isSymbolicLink()){counts.unexpected++;continue;}
          if(/^\.tmp-[a-f0-9]{32}$/.test(entry.name)){counts.temporary++;continue;}
          if(!/^[a-f0-9]{64}\.json$/.test(entry.name)){counts.unexpected++;continue;}
          counts.files++;
        }
      }
      await gate({keyId,actor});
      return {counts,retirementAuthorized:false};
    }
  });
}
