import {createHash} from 'node:crypto';
export const MAX_BACKUP_CHUNK_BYTES=4*1024*1024;
const id=(v,max)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const targetId=v=>typeof v==='string'&&/^[a-z][a-z0-9_-]{0,63}$/.test(v);
const digest=v=>createHash('sha256').update(v).digest('hex');
function scope(v){
  if(!id(v?.applicationId,256)||!id(v.environment,128)||!hex(v.backupId))throw Error('Invalid backup scope');
  return {applicationId:v.applicationId,environment:v.environment,backupId:v.backupId};
}
function verified(value,objectId,size){
  return Buffer.isBuffer(value)&&value.length===size&&digest(value)===objectId;
}
// Adapters MUST implement immutable put-if-absent and bounded reads.
// Payloads are opaque; callers must encrypt before handing them to this router.
export function createBackupStorageRouter({targets,authorize}={}){
  if(!targets||typeof targets!=='object'||Array.isArray(targets)||typeof authorize!=='function')throw Error('Invalid backup router configuration');
  const stores=new Map();
  for(const [name,store] of Object.entries(targets)){
    if(!targetId(name)||typeof store?.put!=='function'||typeof store?.get!=='function')throw Error('Invalid backup storage adapter');
    stores.set(name,{put:store.put.bind(store),get:store.get.bind(store)});
  }
  if(stores.size<1||stores.size>32)throw Error('Invalid backup target count');
  function select(names){
    if(!Array.isArray(names)||names.length<1||names.length>32)throw Error('Invalid backup targets');
    const seen=new Set();
    for(const n of names){if(!targetId(n)||!stores.has(n)||seen.has(n))throw Error('Invalid backup targets');seen.add(n);}
    return [...seen];
  }
  async function allowed(c,target,action,actor){return await authorize({...c,target,action,actor})===true;}
  return Object.freeze({
    async publish(input={}){
      const c=scope(input),names=select(input.targets);
      if(!Buffer.isBuffer(input.bytes)||input.bytes.length<1||input.bytes.length>MAX_BACKUP_CHUNK_BYTES)throw Error('Invalid backup chunk');
      const bytes=Buffer.from(input.bytes),objectId=digest(bytes),size=bytes.length,location={...c,objectId,size};
      const results=[];
      for(const target of names){
        const adapter=stores.get(target);
        try{
          if(!await allowed(location,target,'backup_publish',input.actor)){results.push({target,status:'denied'});continue;}
          const status=await adapter.put({...location,bytes:Buffer.from(bytes)});
          if(!['stored','exists'].includes(status))throw Error('Invalid storage result');
          if(!await allowed(location,target,'backup_verify',input.actor)){results.push({target,status:'unverified'});continue;}
          const actual=await adapter.get({...location,maxBytes:size});
          results.push({target,status:verified(actual,objectId,size)&&await allowed(location,target,'backup_verify',input.actor)?'verified':'unverified'});
        }catch{results.push({target,status:'unavailable'});}
      }
      return {objectId,size,allVerified:results.every(r=>r.status==='verified'),results};
    },
    async fetch(input={}){
      const c=scope(input),[target]=select([input.target]);
      const {objectId,size}=input;
      if(!hex(objectId)||!Number.isInteger(size)||size<1||size>MAX_BACKUP_CHUNK_BYTES)throw Error('Invalid backup chunk reference');
      const location={...c,objectId,size};
      if(!await allowed(location,target,'backup_fetch',input.actor))throw Error('Backup read denied');
      try{
        const bytes=await stores.get(target).get({...location,maxBytes:size});
        if(!verified(bytes,objectId,size))throw Error('Invalid stored chunk');
        if(!await allowed(location,target,'backup_fetch',input.actor))throw Error('Backup read denied');
        return Buffer.from(bytes);
      }catch{throw Error('Backup chunk unavailable');}
    }
  });
}
