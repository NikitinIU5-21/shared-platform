const formats=new Map([['image/jpeg','jpeg'],['image/png','png'],['image/webp','webp']]);
export function createSharpImageProcessor({sharp,maxInputBytes=10*1024*1024}={}){
 if(typeof sharp!=='function'||!Number.isSafeInteger(maxInputBytes)||maxInputBytes<12||maxInputBytes>10*1024*1024)throw new TypeError('Invalid image processor configuration');
 return async function processImage({bytes,sourceMimeType,maxOutputBytes,maxDimension,maxPixels,stripMetadata}={}){
  const format=formats.get(sourceMimeType);
  if(!format||!Buffer.isBuffer(bytes)||bytes.length<12||bytes.length>maxInputBytes||stripMetadata!==true||
   !Number.isSafeInteger(maxOutputBytes)||maxOutputBytes<12||maxOutputBytes>10*1024*1024||
   !Number.isSafeInteger(maxDimension)||maxDimension<1||maxDimension>20000||
   !Number.isSafeInteger(maxPixels)||maxPixels<1||maxPixels>100000000)throw new TypeError('Invalid image processing request');
  const bounded=(w,h)=>Number.isSafeInteger(w)&&Number.isSafeInteger(h)&&w>0&&h>0&&w<=maxDimension&&h<=maxDimension&&w*h<=maxPixels;
  const image=sharp(bytes,{failOn:'warning',limitInputPixels:maxPixels,unlimited:false,animated:false});
  const metadata=await image.metadata();
  if(metadata.format!==format||(metadata.pages??1)!==1||!bounded(metadata.width,metadata.height))throw new Error('Unsupported image dimensions or format');
  const {data,info}=await image.autoOrient().toFormat(format).toBuffer({resolveWithObject:true});
  if(!Buffer.isBuffer(data)||data.length<12||data.length>maxOutputBytes||info.format!==format||!bounded(info.width,info.height))throw new Error('Unsafe encoded image');
  const verified=await sharp(data,{failOn:'warning',limitInputPixels:maxPixels}).metadata();
  if(verified.format!==format||verified.width!==info.width||verified.height!==info.height||(verified.pages??1)!==1||verified.exif||verified.icc||verified.iptc||verified.xmp||verified.comments?.length)throw new Error('Unsafe output metadata');
  return {bytes:data,mimeType:sourceMimeType,width:info.width,height:info.height,reencoded:true,metadataRemoved:true};
 };
}
