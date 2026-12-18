import {createHash} from 'node:crypto';
import {constants as fs} from 'node:fs';
import {lstat,realpath,readdir,open} from 'node:fs/promises';
import {resolve,join,dirname} from 'node:path';

const HEX=/^[a-f0-9]{64}$/;
const KINDS=new Set(['mysql','postgresql','files','configuration','opaque']);
const check=(value,message='Invalid staged backup integrity input')=>{if(!value)throw Error(message);};
const id=(value,max)=>typeof value==='string'&&value.length>=1&&value.length<=max&&!/[^\x21-\x7e]/.test(value);
const hex=value=>typeof value==='string'&&HEX.test(value);
const fingerprint=s=>[s.dev,s.ino,s.uid,s.mode,s.mtimeNs,s.ctimeNs].join(':');
const hash=()=>createHash('sha256');

function validateExpected(expectedStreams){
  check(Array.isArray(expectedStreams)&&expectedStreams.length>=1&&expectedStreams.length<=128);
  const seen=new Set();
  return expectedStreams.map(stream=>{
    check(hex(stream?.streamId)&&stream.streamId!=='0'.repeat(64)&&!seen.has(stream.streamId)&&KINDS.has(stream.kind));
    seen.add(stream.streamId);
    return {streamId:stream.streamId,kind:stream.kind};
  }).sort((a,b)=>a.streamId.localeCompare(b.streamId));
}

/**
 * Independently re-reads a private staged restore and verifies the exact
 * expected stream set, file metadata, byte counts and plaintext SHA-256.
 * This is integrity evidence for staged files, not proof that an application
 * database was imported or accepted.
 */
export async function verifyBackupRestoreStage({staged,stagingRoot,expectedStreams,maxBytes=1024**3}={}){
  check(staged?.status==='staged'&&staged.restoreVerified===false);
  check(id(staged.applicationId,256)&&id(staged.environment,128)&&hex(staged.backupId)&&hex(staged.manifestId));
  check(typeof stagingRoot==='string'&&stagingRoot.startsWith('/')&&resolve(stagingRoot)===stagingRoot&&stagingRoot!=='/');
  check(Number.isSafeInteger(maxBytes)&&maxBytes>=1&&maxBytes<=32*1024**3);
  const expected=validateExpected(expectedStreams);
  check(Array.isArray(staged.streams)&&staged.streams.length===expected.length);
  check(typeof staged.directory==='string'&&resolve(staged.directory)===staged.directory&&dirname(staged.directory)===stagingRoot);
  check(Number.isSafeInteger(staged.totalBytes)&&staged.totalBytes>=0&&staged.totalBytes<=maxBytes);
  const root=await lstat(stagingRoot,{bigint:true});
  check(root.isDirectory()&&!root.isSymbolicLink()&&typeof process.geteuid==='function'
    &&root.uid===BigInt(process.geteuid())&&(root.mode&0o7777n)===0o700n&&await realpath(stagingRoot)===stagingRoot);
  const directory=await lstat(staged.directory,{bigint:true});
  check(directory.isDirectory()&&!directory.isSymbolicLink()&&directory.uid===root.uid
    &&(directory.mode&0o7777n)===0o700n&&await realpath(staged.directory)===staged.directory);
  const actualNames=(await readdir(staged.directory)).sort();
  const names=expected.map(x=>x.streamId+'.stream').sort();
  check(actualNames.length===names.length&&actualNames.every((name,index)=>name===names[index]));
  const rows=new Map(staged.streams.map(row=>[row?.streamId,row]));
  check(rows.size===expected.length&&rows.size===staged.streams.length);
  let total=0;
  const verified=[];
  for(const item of expected){
    const row=rows.get(item.streamId);
    const path=join(staged.directory,item.streamId+'.stream');
    check(row&&row.kind===item.kind&&row.path===path&&Number.isSafeInteger(row.size)&&row.size>=0&&hex(row.sha256));
    const before=await lstat(path,{bigint:true});
    check(before.isFile()&&!before.isSymbolicLink()&&before.uid===root.uid&&(before.mode&0o7777n)===0o600n);
    const handle=await open(path,fs.O_RDONLY|fs.O_NOFOLLOW);
    try{
      const opened=await handle.stat({bigint:true});
      check(opened.isFile()&&fingerprint(opened)===fingerprint(before));
      check(opened.size===BigInt(row.size));
      const digest=hash(),buffer=Buffer.alloc(1024*1024);
      let bytes=0;
      while(true){
        const {bytesRead}=await handle.read(buffer,0,buffer.length,null);
        if(bytesRead===0)break;
        bytes+=bytesRead;
        check(bytes<=row.size&&bytes<=maxBytes-total);
        digest.update(buffer.subarray(0,bytesRead));
      }
      const after=await handle.stat({bigint:true});
      const pathAfter=await lstat(path,{bigint:true});
      check(fingerprint(opened)===fingerprint(after)&&fingerprint(after)===fingerprint(pathAfter));
      check(bytes===row.size&&digest.digest('hex')===row.sha256,'Staged backup stream digest mismatch');
      total+=bytes;
      verified.push({streamId:item.streamId,kind:item.kind,size:bytes,sha256:row.sha256});
    }finally{await handle.close();}
  }
  const directoryAfter=await lstat(staged.directory,{bigint:true});
  const rootAfter=await lstat(stagingRoot,{bigint:true});
  check(fingerprint(directory)===fingerprint(directoryAfter)&&fingerprint(root)===fingerprint(rootAfter));
  check(total===staged.totalBytes&&total<=maxBytes,'Staged backup total byte count mismatch');
  return Object.freeze({
    status:'integrity-verified',
    applicationId:staged.applicationId,
    environment:staged.environment,
    backupId:staged.backupId,
    manifestId:staged.manifestId,
    integrityVerified:true,
    restoreVerified:false,
    totalBytes:total,
    streams:Object.freeze(verified.map(row=>Object.freeze(row)))
  });
}
