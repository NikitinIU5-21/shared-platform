import {createHash} from 'node:crypto';
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=(v,max)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
const check=v=>{if(!v)throw Error('Invalid recovery catalog input or response');};
function scope(v,exact=true){
  check(id(v?.applicationId,256)&&id(v.environment,128)&&(!exact||hex(v.backupId)));
  return exact?{applicationId:v.applicationId,environment:v.environment,backupId:v.backupId}:{applicationId:v.applicationId,environment:v.environment};
}
// Reconstruct a candidate inventory from independent passport replicas, without
// a control database. Historical delivery only; not a retirement ledger.
export function createIndependentRecoveryCatalog({stores,passport,authorize}={}){
  check(stores&&typeof stores==='object'&&!Array.isArray(stores)&&typeof passport?.open==='function'&&typeof authorize==='function');
  const replicas=new Map();
  for(const [name,store] of Object.entries(stores)){
    check(/^[a-z][a-z0-9_-]{0,63}$/.test(name)&&typeof store?.get==='function'&&typeof store?.list==='function');
    replicas.set(name,{get:store.get.bind(store),list:store.list.bind(store)});
  }
  check(replicas.size>=1&&replicas.size<=32);
  async function gate(c,actor,target,action){if(await authorize({...c,actor,target,action})!==true)throw Error('Recovery catalog denied');}
  return Object.freeze({
    async list(v={}){
      const c=scope(v,false),actor=v.actor,after=v.after??null,limit=v.limit??25;
      check((after===null||hex(after))&&Number.isInteger(limit)&&limit>=1&&limit<=100);
      await gate(c,actor,null,'backup_recovery_catalog_list');
      const all=new Set();let frontier=null;
      for(const [target,store] of replicas){
        await gate(c,actor,target,'backup_recovery_catalog_list_replica');
        const page=await store.list({...c,actor,after,limit});
        const ids=page?.backupIds,next=page?.nextAfter;
        check(Array.isArray(ids)&&ids.length<=limit&&(next===null||(ids.length>0&&next===ids.at(-1))));
        let previous=after;
        for(const candidate of ids){
          check(hex(candidate)&&(previous===null||candidate>previous));all.add(candidate);previous=candidate;
        }
        // A replica may return a short page with a continuation. Do not advance
        // beyond its last examined ID, even if other replicas returned more.
        if(next!==null&&(frontier===null||next<frontier))frontier=next;
        await gate(c,actor,target,'backup_recovery_catalog_list_replica');
      }
      const sorted=[...all].sort(),visible=frontier===null?sorted:sorted.filter(x=>x<=frontier),backupIds=visible.slice(0,limit);
      const hasMore=frontier!==null||visible.length>limit||sorted.length>visible.length;
      check(!hasMore||backupIds.length>0);
      await gate(c,actor,null,'backup_recovery_catalog_list');
      return {backupIds,nextAfter:hasMore?backupIds.at(-1):null,replicas:[...replicas.keys()],coverage:'unverified-candidates',restoreVerified:false};
    },
    async inspect(v={}){
      const c=scope(v),actor=v.actor;await gate(c,actor,null,'backup_recovery_catalog_inspect');
      const results=[];let selected=null,conflict=false;
      for(const [target,store] of replicas){
        await gate(c,actor,target,'backup_recovery_catalog_inspect_replica');
        let bytes,decoded;
        try{
          bytes=await store.get({...c,actor});
          check(Buffer.isBuffer(bytes)&&bytes.length>=35&&bytes.length<=16384);
          bytes=Buffer.from(bytes);
        }catch{results.push({target,status:'unavailable'});continue;}
        try{decoded=await passport.open({...c,actor,bytes:Buffer.from(bytes)});}
        catch{results.push({target,status:'unverified'});continue;}
        await gate(c,actor,target,'backup_recovery_catalog_inspect_replica');
        results.push({target,status:'authenticated'});
        if(!selected)selected={bytes,decoded};
        else if(!selected.bytes.equals(bytes))conflict=true;
      }
      await gate(c,actor,null,'backup_recovery_catalog_inspect');
      const base={...c,results,coverage:'historical-delivery-only',eligibility:'unknown',restoreVerified:false};
      if(conflict)return {...base,status:'conflict'};
      if(!selected)return {...base,status:'unavailable'};
      return {...base,status:'authenticated',passportBytes:selected.bytes,passportDigest:createHash('sha256').update(selected.bytes).digest('hex'),passport:selected.decoded};
    }
  });
}
