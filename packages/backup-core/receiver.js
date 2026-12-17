import {createServer} from 'node:http';
import {createHash,timingSafeEqual} from 'node:crypto';
import {MAX_BACKUP_CHUNK_BYTES} from './index.js';
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=(v,max)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
const hash=v=>createHash('sha256').update(v).digest('hex');
const match=/^\/v1\/chunks\/([a-f0-9]{64})\/([a-f0-9]{64})\/([1-9][0-9]{0,6})$/;
function reply(res,status,bytes=Buffer.alloc(0)){
  if(res.destroyed)return;
  res.writeHead(status,{'Content-Type':'application/octet-stream','Content-Length':String(bytes.length),'Cache-Control':'no-store','Connection':'close','X-Content-Type-Options':'nosniff'});
  res.end(bytes);
}
async function body(req,size,timeoutMs){
  const timer=setTimeout(()=>req.destroy(),timeoutMs);
  try{
    const bytes=Buffer.alloc(size);let offset=0;
    for await(const part of req){
      if(!Buffer.isBuffer(part)||part.length>size-offset)throw Error('Invalid body');
      part.copy(bytes,offset);offset+=part.length;
    }
    if(offset!==size||!req.complete)throw Error('Invalid body');
    return bytes;
  }finally{clearTimeout(timer);}
}
// Local-only listener. Expose remotely only behind a separately secured TLS proxy or tunnel.
export async function startBackupReceiver({store,credentials,authorize,port=0,maxConcurrent=8,timeoutMs=15000}={}){
  if(typeof store?.put!=='function'||typeof store?.get!=='function'||typeof authorize!=='function'||!Array.isArray(credentials)||credentials.length<1||credentials.length>256||!Number.isInteger(port)||port<0||port>65535||!Number.isInteger(maxConcurrent)||maxConcurrent<1||maxConcurrent>32||!Number.isInteger(timeoutMs)||timeoutMs<1000||timeoutMs>120000)throw Error('Invalid receiver configuration');
  const seen=new Set(),entries=[];
  for(const c of credentials){
    if(!hex(c?.tokenHash)||seen.has(c.tokenHash)||!id(c.applicationId,256)||!id(c.environment,128)||typeof c.read!=='boolean'||typeof c.write!=='boolean'||(!c.read&&!c.write))throw Error('Invalid receiver credential');
    seen.add(c.tokenHash);
    entries.push(Object.freeze({hash:Buffer.from(c.tokenHash,'hex'),applicationId:c.applicationId,environment:c.environment,read:c.read,write:c.write}));
  }
  let active=0;
  const server=createServer({maxHeaderSize:8192,headersTimeout:timeoutMs,requestTimeout:timeoutMs,keepAliveTimeout:1000,connectionsCheckingInterval:1000},async(req,res)=>{
    if(active>=maxConcurrent){reply(res,503);return;}
    active++;
    try{
      const path=match.exec(req.url??''),method=req.method;
      if(!path||(method!=='PUT'&&method!=='GET')){reply(res,404);return;}
      const size=Number(path[3]);
      if(size>MAX_BACKUP_CHUNK_BYTES){reply(res,413);return;}
      const token=/^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization??'');
      if(!token){reply(res,403);return;}
      const digest=Buffer.from(hash(token[1]),'hex');
      let credential;
      for(const entry of entries)if(timingSafeEqual(entry.hash,digest))credential=entry;
      digest.fill(0);
      if(!credential||!(method==='PUT'?credential.write:credential.read)){reply(res,403);return;}
      const location={applicationId:credential.applicationId,environment:credential.environment,backupId:path[1],objectId:path[2],size};
      const action=method==='PUT'?'backup_receive':'backup_download';
      const allowed=async()=>await authorize({...location,action})===true;
      if(!await allowed()){reply(res,403);return;}
      const length=req.headers['content-length'];
      if(req.headers['transfer-encoding']!==undefined||req.headers['content-encoding']!==undefined||(method==='PUT'?(length!==String(size)||req.headers['content-type']!=='application/octet-stream'):(length!==undefined&&length!=='0'))){reply(res,400);return;}
      if(method==='PUT'){
        const bytes=await body(req,size,timeoutMs);
        if(hash(bytes)!==location.objectId){reply(res,400);return;}
        if(!await allowed()){reply(res,403);return;}
        const status=await store.put({...location,bytes});
        if(!['stored','exists'].includes(status))throw Error('Invalid store result');
        const readback=await store.get({...location,maxBytes:size});
        if(!Buffer.isBuffer(readback)||readback.length!==size||hash(readback)!==location.objectId)throw Error('Invalid readback');
        if(!await allowed()){reply(res,403);return;}
        reply(res,status==='stored'?201:200);return;
      }
      const bytes=await store.get({...location,maxBytes:size});
      if(!Buffer.isBuffer(bytes)||bytes.length!==size||hash(bytes)!==location.objectId)throw Error('Invalid stored object');
      if(!await allowed()){reply(res,403);return;}
      reply(res,200,bytes);
    }catch{reply(res,503);}
    finally{active--;}
  });
  server.maxConnections=maxConcurrent*2;
  server.maxRequestsPerSocket=1;
  server.on('checkContinue',(_req,res)=>reply(res,417));
  server.on('checkExpectation',(_req,res)=>reply(res,417));
  await new Promise((ok,fail)=>{
    server.once('error',fail);
    server.listen(port,'127.0.0.1',()=>{server.off('error',fail);ok();});
  });
  return server;
}
