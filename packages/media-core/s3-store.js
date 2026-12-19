import {createHash} from 'node:crypto';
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

export function createS3MediaObjectStore({transport,maxObjectBytes=15*1024*1024}={}){
  if(!transport||!['put','get','delete'].every(k=>typeof transport[k]==='function')||!Number.isSafeInteger(maxObjectBytes)||maxObjectBytes<1024||maxObjectBytes>64*1024*1024)throw new TypeError('Invalid S3 media configuration');
  function key(applicationId,objectId){
    if(!validId(applicationId)||!validObjectId(objectId))throw new TypeError('Invalid media scope');
    return 'media/v1/'+hash(applicationId)+'/'+hash(objectId)+'.json';
  }
  function encode(envelope){
    if(!validEnvelope(envelope,maxObjectBytes))throw new TypeError('Invalid encrypted envelope');
    const body=Buffer.from(JSON.stringify(envelope));
    if(body.length>maxObjectBytes)throw new TypeError('Encrypted object too large');
    return body;
  }
  async function read(k){
    const result=await transport.get({key:k,maxBytes:maxObjectBytes});
    if(result===null)return null;
    if(!result||!Buffer.isBuffer(result.body)||result.body.length>maxObjectBytes||typeof result.etag!=='string'||!result.etag)throw new Error('Invalid S3 response');
    const envelope=JSON.parse(result.body.toString('utf8'));
    if(!validEnvelope(envelope,maxObjectBytes))throw new Error('Invalid stored envelope');
    return {envelope,etag:result.etag};
  }
  return Object.freeze({
    async put({applicationId,objectId,envelope}={}){
      const result=await transport.put({key:key(applicationId,objectId),body:encode(envelope),ifNoneMatch:'*'});
      if(result!==true&&result!==false)throw new Error('Invalid conditional write response');
      return result;
    },
    async get({applicationId,objectId}={}){return (await read(key(applicationId,objectId)))?.envelope??null;},
    async replace({applicationId,objectId,envelope}={}){
      const k=key(applicationId,objectId),body=encode(envelope),old=await read(k);
      if(!old)return false;
      const result=await transport.put({key:k,body,ifMatch:old.etag});
      if(result!==true&&result!==false)throw new Error('Invalid conditional write response');
      return result;
    },
    async delete({applicationId,objectId}={}){
      if(await transport.delete({key:key(applicationId,objectId)})!==true)throw new Error('S3 deletion not confirmed');
      return true;
    }
  });
}
