import {createHash} from 'node:crypto';
import {constants as fs} from 'node:fs';
import {lstat,realpath,mkdtemp,open,rm} from 'node:fs/promises';
import {resolve,join,isAbsolute} from 'node:path';

const hex=v=>typeof v==='string' && /^[a-f0-9]{64}$/.test(v);
const id=(v,max)=>typeof v==='string' && v.length>=1 && v.length<=max && !/[^\x21-\x7e]/.test(v);
const kinds=['mysql','postgresql','files','configuration','opaque'];
const check=ok=>{if(!ok) throw Error('Invalid backup recovery input or data');};
const hash=b=>createHash('sha256').update(b).digest('hex');
const fingerprint=s=>[s.dev,s.ino,s.uid,s.mode].join(':');

// The configured guard holds the host retention barrier for all source reads.
// Outputs are private staged artifacts; no engine imports or application activation here.
export function createBackupRestore({router,passportCodec,manifestCodec,chunkCodec,authorize,
  withRecoveryGuard,stagingRoot,expectedStreams,maxBytes=1024**3}={}) {
  check(typeof router?.fetch==='function' && typeof passportCodec?.open==='function'
    && typeof manifestCodec?.open==='function' && typeof chunkCodec?.decrypt==='function'
    && typeof authorize==='function' && typeof withRecoveryGuard==='function');
  check(typeof stagingRoot==='string' && isAbsolute(stagingRoot) && stagingRoot!=='/' && resolve(stagingRoot)===stagingRoot
    && typeof process.geteuid==='function');
  check(Number.isSafeInteger(maxBytes) && maxBytes>=1 && maxBytes<=32*1024**3);
  check(Array.isArray(expectedStreams) && expectedStreams.length>=1 && expectedStreams.length<=128);
  const expected=new Map();
  for(const s of expectedStreams) {
    check(hex(s?.streamId) && !['0'.repeat(64),'f'.repeat(64)].includes(s.streamId)
      && kinds.includes(s.kind) && !expected.has(s.streamId));
    expected.set(s.streamId,s.kind);
  }
  return async function restore(input={}) {
    const {applicationId,environment,backupId,actor}=input;
    check(id(applicationId,256) && id(environment,128) && hex(backupId));
    check(Buffer.isBuffer(input.passportBytes) && input.passportBytes.length>=35 && input.passportBytes.length<=16384);
    const passportBytes=Buffer.from(input.passportBytes);
    const scope={applicationId,environment,backupId,actor};
    async function gate() {
      if(await authorize({...scope,action:'backup_restore_stage'})!==true) throw Error('Backup restore denied');
    }
    await gate();
    const root=await lstat(stagingRoot);
    async function checkRoot() {
      const current=await lstat(stagingRoot);
      check(current.isDirectory() && current.uid===process.geteuid() && (current.mode&0o7777)===0o700
        && fingerprint(current)===fingerprint(root) && await realpath(stagingRoot)===stagingRoot);
    }
    await checkRoot();
    let directory, complete=false, entered=false;
    try {
      const result=await withRecoveryGuard(scope,async assertActive=>{
        check(!entered && typeof assertActive==='function');
        entered=true;
        const guard=async()=>{await gate();await assertActive();};
        await guard();
        const passport=await passportCodec.open({...scope,bytes:passportBytes});
        const targets=passport.completeTargets.slice();
        check(targets.length>=1 && targets.length<=32 && passport.totalBytes<=maxBytes);
        // Verify bytes and authentication context independently of transport success.
        const used=new Set();
        async function fetch(reference,decode) {
          for(const target of targets) {
            await guard();
            let value;
            try {
              const bytes=await router.fetch({...scope,target,objectId:reference.objectId,size:reference.size});
              check(Buffer.isBuffer(bytes) && bytes.length===reference.size && hash(bytes)===reference.objectId);
              value=decode(bytes);
            } catch {continue;}
            try {await guard();}
            catch(error){if(Buffer.isBuffer(value)) value.fill(0);throw error;}
            used.add(target);
            return value;
          }
          throw Error('No authenticated backup object available');
        }
        const manifest=await fetch(passport.reference,bytes=>manifestCodec.open({...scope,reference:passport.reference,bytes}));
        check(manifest.chunkCount===passport.chunkCount && manifest.totalBytes===passport.totalBytes
          && manifest.totalBytes<=maxBytes && manifest.streams.length===expected.size
          && manifest.streams.every(s=>expected.get(s.streamId)===s.kind));
        await guard();
        await checkRoot();
        directory=await mkdtemp(join(stagingRoot,'restore-'));
        const outputs=[];
        for(const stream of manifest.streams) {
          await guard();
          const path=join(directory,stream.streamId+'.stream');
          const file=await open(path,fs.O_WRONLY|fs.O_CREAT|fs.O_EXCL|fs.O_NOFOLLOW,0o600);
          let total=0;
          const plainHash=createHash('sha256');
          try {
            for(const [index,ref] of stream.chunks.entries()){
              const plain=await fetch(ref,bytes=>chunkCodec.decrypt({...scope,streamId:stream.streamId,index,
                bytes,expectedKeyId:ref.keyId}));
              try {
                check(Buffer.isBuffer(plain) && plain.length===ref.plainSize);
                total+=plain.length;
                check(total<=stream.totalBytes);
                plainHash.update(plain);
                let offset=0;
                while(offset<plain.length){
                  const {bytesWritten}=await file.write(plain,offset,plain.length-offset);
                  check(bytesWritten>0);offset+=bytesWritten;
                }
              } finally {plain.fill(0);}
            }
            check(total===stream.totalBytes);
            await file.sync();
          } finally {await file.close();}
          outputs.push({streamId:stream.streamId,kind:stream.kind,path,size:total,sha256:plainHash.digest('hex')});
        }
        await guard();
        await checkRoot();
        complete=true;
        return {applicationId,environment,backupId,manifestId:passport.reference.objectId,
          status:'staged',directory,streams:outputs,totalBytes:manifest.totalBytes,
          targetsUsed:[...used],restoreVerified:false};
      });
      check(entered && complete && result?.directory===directory);
      await gate();
      return result;
    } catch(error) {
      if(directory){
        // Trusted private root and UID; never recursively remove caller-supplied paths.
        await checkRoot();
        await rm(directory,{recursive:true,force:true});
      }
      throw error;
    }
  };
}
