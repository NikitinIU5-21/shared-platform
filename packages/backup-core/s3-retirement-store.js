import {createHash} from 'node:crypto';
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=(v,max)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
const check=v=>{if(!v)throw Error('Invalid retirement marker storage input or response');};
const valid=b=>Buffer.isBuffer(b)&&b.length===68&&b.subarray(0,4).equals(Buffer.from('SRT1'));
function scope(v){
  check(id(v?.applicationId,256)&&id(v.environment,128)&&hex(v.backupId));
  return {applicationId:v.applicationId,environment:v.environment,backupId:v.backupId};
}
// Dedicated immutable namespace; no delete or overwrite API. Host qualifies
// conditional creation, strong consistency, exact NoSuchKey and credentials.
export function createS3RetirementStore({client,PutObjectCommand,GetObjectCommand,bucket,prefix='retirement-witnesses',timeoutMs=30000,authorize}={}){
  check(typeof client?.send==='function'&&[PutObjectCommand,GetObjectCommand,authorize].every(f=>typeof f==='function'));
  check(typeof bucket==='string'&&/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)&&!bucket.includes('..'));
  check(typeof prefix==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(prefix)&&Number.isInteger(timeoutMs)&&timeoutMs>=1000&&timeoutMs<=120000);
  const object=c=>({Bucket:bucket,Key:prefix+'/'+createHash('sha256').update(JSON.stringify(['shared-platform-retirement-witness',c.applicationId,c.environment,c.backupId])).digest('hex')+'.retired'});
  const send=(Command,input)=>client.send(new Command(input),{abortSignal:AbortSignal.timeout(timeoutMs)});
  async function gate(c,actor,action){if(await authorize({...c,actor,action})!==true)throw Error('Retirement marker storage denied');}
  async function read(c){
    let response;
    try{response=await send(GetObjectCommand,object(c));}
    catch(e){if(e?.name==='NoSuchKey'&&e.$metadata?.httpStatusCode===404)return null;throw e;}
    const {Body,ContentLength}=response;
    try{
      check(ContentLength===68&&typeof Body?.[Symbol.asyncIterator]==='function');
      const result=Buffer.alloc(68);let offset=0;
      for await(const part of Body){check(part instanceof Uint8Array&&part.length<=68-offset);result.set(part,offset);offset+=part.length;}
      check(offset===68&&valid(result));return result;
    }finally{Body?.destroy?.();}
  }
  return Object.freeze({
    async lookup(v={}){
      const c=scope(v);await gate(c,v.actor,'backup_retirement_marker_read');
      const result=await read(c);
      await gate(c,v.actor,'backup_retirement_marker_read');return result;
    },
    async put(v={}){
      const c=scope(v);check(valid(v.bytes));const bytes=Buffer.from(v.bytes);
      await gate(c,v.actor,'backup_retirement_marker_write');
      let status='stored';
      try{await send(PutObjectCommand,{...object(c),Body:bytes,ContentLength:68,IfNoneMatch:'*'});}
      catch(e){if(e?.$metadata?.httpStatusCode!==412)throw e;status='exists';}
      await gate(c,v.actor,'backup_retirement_marker_write');
      const actual=await read(c);
      if(!Buffer.isBuffer(actual)||!actual.equals(bytes))throw Error('Retirement marker conflict');
      await gate(c,v.actor,'backup_retirement_marker_write');return status;
    }
  });
}
