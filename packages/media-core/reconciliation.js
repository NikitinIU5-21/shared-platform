import {createHash} from 'node:crypto';
import {lstat,realpath,opendir} from 'node:fs/promises';
import {resolve,join,isAbsolute} from 'node:path';
const id=(v,max=256)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
const hash=v=>createHash('sha256').update(v,'utf8').digest('hex');
// Bounded full scan for smaller app stores. No positive result if limits are exceeded.
export function createMediaReconciliation({rootDir,applicationId,listIds,inspect,authorize,canMaintain}={}){
  if(typeof rootDir!=='string'||!isAbsolute(rootDir)||!id(applicationId)||![listIds,inspect,authorize,canMaintain].every(f=>typeof f==='function'))throw new TypeError('Invalid reconciliation configuration');
  const root=resolve(rootDir),appHash=hash(applicationId);
  return async function run({keyId,actor,limit=500}={}){
    if(!id(keyId,128)||!Number.isInteger(limit)||limit<1||limit>2000)throw new TypeError('Invalid reconciliation scope');
    const scope={applicationId,keyId,actor,action:'media_reconcile'};
    async function gate(){if(await authorize({...scope})!==true||await canMaintain({...scope})!==true)throw new Error('Media reconciliation denied');}
    await gate();
    const ids=await listIds({applicationId,limit:limit+1});
    if(!Array.isArray(ids)||ids.some(v=>!uuid(v))||new Set(ids).size!==ids.length)throw new Error('Invalid metadata inventory');
    if(ids.length>limit)return {complete:false,reason:'metadata_limit'};
    const expected=new Map(ids.map(v=>[hash(v)+'.json',v])),seen=new Set();
    const counts={metadata:ids.length,files:0,matched:0,missing:0,orphan:0,temporary:0,unexpected:0,verified:0,pending:0,failed:0,usesKey:0};
    async function directory(path,optional=false){
      let stat;try{stat=await lstat(path);}catch(e){if(optional&&e?.code==='ENOENT')return false;throw e;}
      if(!stat.isDirectory()||stat.isSymbolicLink()||await realpath(path)!==path)throw new Error('Unsafe inventory directory');
      return true;
    }
    await directory(root);
    const parent=join(root,appHash.slice(0,2)),dir=join(parent,appHash);
    if(await directory(parent,true)&&await directory(dir,true)){
      let entries=0;
      for await(const entry of await opendir(dir)){
        if(++entries>limit)return {complete:false,reason:'filesystem_limit'};
        const name=entry.name;
        if(!entry.isFile()||entry.isSymbolicLink()){counts.unexpected++;continue;}
        if(/^\.tmp-[a-f0-9]{32}$/.test(name)){counts.temporary++;continue;}
        if(!/^[a-f0-9]{64}\.json$/.test(name)){counts.unexpected++;continue;}
        counts.files++;
        if(expected.has(name)){seen.add(name);counts.matched++;}else counts.orphan++;
      }
    }
    for(const [name,objectId] of expected){
      if(!seen.has(name)){counts.missing++;continue;}
      await gate();
      const value=await inspect({objectId,keyId,actor});
      if(value?.verified===true&&typeof value.usesKey==='boolean'&&['verified','pending'].includes(value.status)){
        counts.verified++;if(value.status==='pending')counts.pending++;if(value.usesKey)counts.usesKey++;
      }else counts.failed++;
    }
    await gate();
    return {complete:true,counts,clean:counts.missing+counts.orphan+counts.temporary+counts.unexpected+counts.pending+counts.failed===0,retirementAuthorized:false};
  };
}
