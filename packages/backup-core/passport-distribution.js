import {createHash} from 'node:crypto';
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=(v,max)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
const targetId=v=>typeof v==='string'&&/^[a-z][a-z0-9_-]{0,63}$/.test(v);
const invalid=()=>{throw Error('Invalid passport distribution input');};
function scope(v){
  if(!id(v?.applicationId,256)||!id(v.environment,128)||!hex(v.backupId))invalid();
  return {applicationId:v.applicationId,environment:v.environment,backupId:v.backupId};
}
// The caller persists the original ciphertext before calling publish; never reseal on retry.
export function createPassportDistributor({stores,passport,authorize}={}){
  if(!stores||typeof stores!=='object'||Array.isArray(stores)||typeof passport?.open!=='function'||typeof authorize!=='function')invalid();
  const adapters=new Map();
  for(const [name,store] of Object.entries(stores)){
    if(!targetId(name)||typeof store?.put!=='function'||typeof store?.get!=='function')invalid();
    adapters.set(name,{put:store.put.bind(store),get:store.get.bind(store)});
  }
  if(adapters.size<1||adapters.size>32)invalid();
  return Object.freeze({
    async publish(v={}){
      const c=scope(v),actor=v.actor;
      if(!Buffer.isBuffer(v.bytes)||v.bytes.length<35||v.bytes.length>16384||!Array.isArray(v.targets)||v.targets.length<1||v.targets.length>32)invalid();
      const names=[];
      for(const t of v.targets){if(!targetId(t)||!adapters.has(t)||names.includes(t))invalid();names.push(t);}
      const bytes=Buffer.from(v.bytes),digest=createHash('sha256').update(bytes).digest('hex');
      const gate=async(target,action)=>await authorize({...c,actor,target,action})===true;
      if(!await gate(null,'backup_passport_distribute'))throw Error('Passport distribution denied');
      // Authenticate the scope and format before touching any destination.
      await passport.open({...c,actor,bytes:Buffer.from(bytes)});
      const results=[];
      for(const target of names){
        const store=adapters.get(target);let status;
        try{
          if(!await gate(target,'backup_passport_distribute_write'))status='denied';
          else{
            const written=await store.put({...c,actor,bytes:Buffer.from(bytes)});
            if(!['stored','exists'].includes(written))throw Error('Invalid passport storage result');
            if(!await gate(target,'backup_passport_distribute_verify'))status='unverified';
            else{
              const actual=await store.get({...c,actor});
              status=Buffer.isBuffer(actual)&&actual.length===bytes.length&&actual.equals(bytes)&&await gate(target,'backup_passport_distribute_verify')?'verified':'unverified';
            }
          }
        }catch{status='unavailable';}
        results.push({target,status});
      }
      if(!await gate(null,'backup_passport_distribute'))throw Error('Passport distribution denied');
      return {digest,size:bytes.length,results,verifiedTargets:results.filter(r=>r.status==='verified').map(r=>r.target),allVerified:results.every(r=>r.status==='verified'),restoreVerified:false};
    }
  });
}
