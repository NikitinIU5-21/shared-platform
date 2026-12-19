// Inject the application-owned S3 client and SDK command constructors.
export function createS3SdkTransport({client,bucket,PutObjectCommand,GetObjectCommand,DeleteObjectCommand}={}){
 if(!client||typeof client.send!=='function'||typeof bucket!=='string'||!bucket||![PutObjectCommand,GetObjectCommand,DeleteObjectCommand].every(c=>typeof c==='function'))throw new TypeError('Invalid S3 transport configuration');
 const missing=e=>e?.name==='NoSuchKey'&&e?.$metadata?.httpStatusCode===404;
 return Object.freeze({
  async put({key,body,ifNoneMatch,ifMatch}){
   if(!Buffer.isBuffer(body)||((ifNoneMatch==='*')===(typeof ifMatch==='string'&&ifMatch.length>0)))throw new TypeError('Conditional write required');
   try{
    await client.send(new PutObjectCommand({Bucket:bucket,Key:key,Body:body,ContentType:'application/json',...(ifNoneMatch==='*'?{IfNoneMatch:'*'}:{IfMatch:ifMatch})}));
    return true;
   }catch(e){if(e?.name==='PreconditionFailed'&&e?.$metadata?.httpStatusCode===412)return false;throw e;}
  },
  async get({key,maxBytes}){
   if(!Number.isSafeInteger(maxBytes)||maxBytes<1||maxBytes>64*1024*1024)throw new TypeError('Invalid read limit');
   let response;
   try{response=await client.send(new GetObjectCommand({Bucket:bucket,Key:key}));}catch(e){if(missing(e))return null;throw e;}
   const body=response.Body;
   try{
    if(!body||typeof body[Symbol.asyncIterator]!=='function'||typeof response.ETag!=='string'||!response.ETag)throw new Error('Invalid S3 body');
    if(response.ContentLength!==undefined&&(!Number.isSafeInteger(response.ContentLength)||response.ContentLength<0||response.ContentLength>maxBytes))throw new Error('Invalid S3 content length');
    const chunks=[];let total=0;
    for await(const chunk of body){
     if(!(chunk instanceof Uint8Array))throw new Error('Invalid S3 chunk');
     total+=chunk.byteLength;if(total>maxBytes)throw new Error('S3 object exceeds limit');
     chunks.push(Buffer.from(chunk));
    }
    if(response.ContentLength!==undefined&&total!==response.ContentLength)throw new Error('Incomplete S3 object');
    return {body:Buffer.concat(chunks,total),etag:response.ETag};
   }finally{if(typeof body?.destroy==='function')body.destroy();}
  },
  async delete({key}){
   await client.send(new DeleteObjectCommand({Bucket:bucket,Key:key}));return true;
  }
 });
}
