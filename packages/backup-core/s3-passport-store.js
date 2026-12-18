import {createHash} from 'node:crypto';
const MAX_BYTES=16384;
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=(v,max)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
const check=v=>{if(!v)throw Error('Invalid S3 passport storage input or response');};
function scope(v,exact=true){
  check(id(v?.applicationId,256)&&id(v.environment,128)&&(!exact||hex(v.backupId)));
  return exact?{applicationId:v.applicationId,environment:v.environment,backupId:v.backupId}:{applicationId:v.applicationId,environment:v.environment};
}
function validBytes(b){
  if(!Buffer.isBuffer(b)||b.length<35||b.length>MAX_BYTES||!b.subarray(0,4).equals(Buffer.from('SBK1')))return false;
  const n=b[4];return n>=1&&n<=128&&b.length>33+n&&id(b.subarray(5,5+n).toString('latin1'),128);
}
// General-purpose S3-compatible bucket with lexicographic ListObjectsV2,
// StartAfter and enforced If-None-Match: *. Host owns credentials and TLS.
export function createS3PassportStore({client,PutObjectCommand,GetObjectCommand,ListObjectsV2Command,bucket,prefix='recovery-passports',timeoutMs=30000,authorize}={}){
  check(typeof client?.send==='function'&&[PutObjectCommand,GetObjectCommand,ListObjectsV2Command,authorize].every(f=>typeof f==='function'));
  check(typeof bucket==='string'&&/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)&&!bucket.includes('..'));
  check(typeof prefix==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(prefix)&&Number.isInteger(timeoutMs)&&timeoutMs>=1000&&timeoutMs<=120000);
  const namespace=c=>prefix+'/'+createHash('sha256').update(JSON.stringify(['shared-platform-recovery-passport',c.applicationId,c.environment])).digest('hex')+'/';
  const key=c=>namespace(c)+c.backupId+'.passport';
  const send=(Command,input)=>client.send(new Command({Bucket:bucket,...input}),{abortSignal:AbortSignal.timeout(timeoutMs)});
  async function gate(c,actor,action){if(await authorize({...c,actor,action})!==true)throw Error('Passport storage denied');}
  async function read(c){
    const {Body,ContentLength}=await send(GetObjectCommand,{Key:key(c)});
    try{
      check(Number.isInteger(ContentLength)&&ContentLength>=35&&ContentLength<=MAX_BYTES&&typeof Body?.[Symbol.asyncIterator]==='function');
      const bytes=Buffer.alloc(ContentLength);let offset=0;
      for await(const part of Body){
        check(part instanceof Uint8Array&&part.length<=bytes.length-offset);
        bytes.set(part,offset);offset+=part.length;
      }
      check(offset===bytes.length&&validBytes(bytes));return bytes;
    }finally{Body?.destroy?.();}
  }
  return Object.freeze({
    async put(v={}){
      const c=scope(v),actor=v.actor;check(validBytes(v.bytes));const bytes=Buffer.from(v.bytes);
      await gate(c,actor,'backup_passport_store');
      let status='stored';
      try{await send(PutObjectCommand,{Key:key(c),Body:bytes,ContentLength:bytes.length,IfNoneMatch:'*'});}
      catch(e){if(e?.$metadata?.httpStatusCode!==412)throw Error('Passport storage write failed');status='exists';}
      await gate(c,actor,'backup_passport_store');
      // Both a successful create and an apparent collision require readback.
      if(!(await read(c)).equals(bytes))throw Error('Passport conflict');
      await gate(c,actor,'backup_passport_store');return status;
    },
    async get(v={}){
      const c=scope(v),actor=v.actor;await gate(c,actor,'backup_passport_fetch');
      let bytes;try{bytes=await read(c);}catch{throw Error('Passport unavailable');}
      await gate(c,actor,'backup_passport_fetch');return bytes;
    },
    async list(v={}){
      const c=scope(v,false),actor=v.actor,after=v.after??null,limit=v.limit??25;
      check((after===null||hex(after))&&Number.isInteger(limit)&&limit>=1&&limit<=100);
      await gate(c,actor,'backup_passport_list');
      const p=namespace(c),input={Prefix:p,MaxKeys:limit+1};
      if(after!==null)input.StartAfter=p+after+'.passport';
      const page=await send(ListObjectsV2Command,input),rows=page.Contents??[];
      check(Array.isArray(rows)&&rows.length<=limit+1&&typeof page.IsTruncated==='boolean');
      check(page.KeyCount===rows.length&&(!page.IsTruncated||rows.length>0));
      const ids=[];let previous=after;
      for(const row of rows){
        const k=row?.Key;check(typeof k==='string'&&k.startsWith(p)&&k.endsWith('.passport'));
        const backupId=k.slice(p.length,-9);check(hex(backupId)&&(previous===null||backupId>previous));
        ids.push(backupId);previous=backupId;
      }
      const items=ids.slice(0,limit);
      await gate(c,actor,'backup_passport_list');
      return {backupIds:items,nextAfter:ids.length>limit||page.IsTruncated?items.at(-1):null,coverage:'unverified-filenames',restoreVerified:false};
    }
  });
}
