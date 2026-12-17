import {request as httpRequest} from 'node:http';
import {request as httpsRequest} from 'node:https';
import {createHash} from 'node:crypto';
import {MAX_BACKUP_CHUNK_BYTES} from './index.js';
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=(v,max)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
const digest=v=>createHash('sha256').update(v).digest('hex');
export function createBackupReceiverClient({origin,token,applicationId,environment,timeoutMs=15000}={}){
  if(typeof origin!=='string'||!/^https?:\/\/[A-Za-z0-9.-]+(?::[0-9]{1,5})?\/?$/.test(origin)||!hex(token)||!id(applicationId,256)||!id(environment,128)||!Number.isInteger(timeoutMs)||timeoutMs<1000||timeoutMs>120000)throw Error('Invalid receiver client configuration');
  const url=new URL(origin);
  if(url.protocol!=='https:'&&!(url.protocol==='http:'&&url.hostname==='127.0.0.1'))throw Error('Secure receiver transport required');
  function location(v){
    if(v?.applicationId!==applicationId||v.environment!==environment||!hex(v.backupId)||!hex(v.objectId)||!Number.isInteger(v.size)||v.size<1||v.size>MAX_BACKUP_CHUNK_BYTES)throw Error('Invalid receiver location');
    return '/v1/chunks/'+v.backupId+'/'+v.objectId+'/'+v.size;
  }
  function send(path,method,size,bytes){
    return new Promise((ok,fail)=>{
      const headers={Authorization:'Bearer '+token,'Accept-Encoding':'identity','Connection':'close'};
      if(method==='PUT'){headers['Content-Type']='application/octet-stream';headers['Content-Length']=String(size);}
      let timer,finished=false;
      const end=(error,result)=>{if(finished)return;finished=true;clearTimeout(timer);if(error)fail(Error('Backup receiver unavailable'));else ok(result);};
      const make=url.protocol==='https:'?httpsRequest:httpRequest;
      const req=make(url,{method,path,headers,agent:false,rejectUnauthorized:true},res=>{
        const expected=method==='PUT'?0:size;
        if(!(method==='PUT'?[200,201].includes(res.statusCode):res.statusCode===200)||res.headers['content-encoding']!==undefined||res.headers['content-length']!==String(expected)){res.destroy();end(true);return;}
        const result=Buffer.alloc(expected);let offset=0;
        res.on('data',part=>{if(part.length>expected-offset){res.destroy();end(true);return;}part.copy(result,offset);offset+=part.length;});
        res.on('aborted',()=>end(true));res.on('error',()=>end(true));
        res.on('end',()=>{if(!res.complete||offset!==expected)end(true);else end(false,{status:res.statusCode,bytes:result});});
      });
      req.on('error',()=>end(true));
      timer=setTimeout(()=>{req.destroy();end(true);},timeoutMs);
      req.end(bytes);
    });
  }
  return Object.freeze({
    async put(v){
      const path=location(v);
      if(!Buffer.isBuffer(v.bytes)||v.bytes.length!==v.size||digest(v.bytes)!==v.objectId)throw Error('Invalid backup bytes');
      const r=await send(path,'PUT',v.size,Buffer.from(v.bytes));return r.status===201?'stored':'exists';
    },
    async get(v){
      const path=location(v);
      if(!Number.isInteger(v.maxBytes)||v.maxBytes<v.size||v.maxBytes>MAX_BACKUP_CHUNK_BYTES)throw Error('Invalid backup read bound');
      const r=await send(path,'GET',v.size);
      if(digest(r.bytes)!==v.objectId)throw Error('Backup receiver unavailable');
      return r.bytes;
    }
  });
}
