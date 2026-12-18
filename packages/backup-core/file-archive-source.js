import {constants as fs} from 'node:fs';
import {open,opendir,lstat,realpath} from 'node:fs/promises';
import {resolve,isAbsolute} from 'node:path';

const check = ok => { if (!ok) throw Error('Invalid file archive'); };
const id = (v,max) => typeof v==='string' && v.length>0 && v.length<=max && !/[^\x21-\x7e]/.test(v);
const component = s => s && s!=='.' && s!=='..' && !/[\\/\x00-\x1f\x7f]/.test(s)
  && Buffer.from(s).toString()===s && Buffer.byteLength(s)<=255;
const statOptions = {bigint:true};
const same = (a,b) => ['dev','ino','size','mtimeNs','ctimeNs','mode','nlink'].every(k=>a[k]===b[k]);
const pad = n => (512-n%512)%512;

// POSIX tar with private restore modes and PAX paths for long or Unicode names.
function header(name,type,size,mtime) {
  const block = Buffer.alloc(512);
  function octal(pos,len,n) {
    const digits=n.toString(8);
    check(digits.length<len && n>=0);
    block.write(digits.padStart(len-1,'0'),pos);
  }
  block.write(name);
  octal(100,8,type==='5'?0o700:0o600);
  octal(108,8,0);
  octal(116,8,0);
  octal(124,12,size);
  octal(136,12,mtime);
  block.fill(32,148,156);
  block.write(type,156);
  block.write('ustar\0'+'00',257);
  octal(148,7,block.reduce((sum,n)=>sum+n,0));
  return block;
}
function* metadata(path,type,size,mtime,number) {
  if (Buffer.byteLength(path)>100 || /[^\x20-\x7e]/.test(path)) {
    const field=' path='+path+'\n';
    const bytes=Buffer.byteLength(field);
    let len=bytes+1;
    while(len!==bytes+String(len).length) len=bytes+String(len).length;
    yield header('PaxHeaders/'+number,'x',len,0);
    yield Buffer.concat([Buffer.from(len+field),Buffer.alloc(pad(len))]);
    path='entry-'+number;
  }
  yield header(path,type,size,mtime);
}

export function createFileArchiveSource({
  applicationId,environment,streamId,kind='files',rootDir,paths,
  maxEntries=100000,maxBytes=1024**3
}={}) {
  check(process.platform==='linux' && id(applicationId,256) && id(environment,128));
  check(typeof streamId==='string' && /^[a-f0-9]{64}$/.test(streamId) && !['0'.repeat(64),'f'.repeat(64)].includes(streamId));
  check(['files','configuration'].includes(kind) && typeof rootDir==='string' && isAbsolute(rootDir)
    && rootDir!=='/' && resolve(rootDir)===rootDir);
  check(Number.isSafeInteger(maxBytes) && maxBytes>=1024 && maxBytes<=32*1024**3);
  check(Number.isInteger(maxEntries) && maxEntries>=1 && maxEntries<=1000000);
  // A configuration profile always names exact files. Media may use a whole dedicated tree.
  const selected=new Map();
  if (paths!==undefined || kind==='configuration') {
    check(Array.isArray(paths) && paths.length>0 && paths.length<=maxEntries);
    for (const path of paths) {
      check(typeof path==='string' && Buffer.byteLength(path)<=4096);
      const parts=path.split('/');
      check(parts.length<=64 && parts.every(component));
      let node=selected;
      for (const part of parts.slice(0,-1)) {
        if (!node.has(part)) node.set(part,new Map());
        node=node.get(part);
        check(node instanceof Map);
      }
      check(!node.has(parts.at(-1)));
      node.set(parts.at(-1),null);
    }
  }

  async function* archive(scope) {
    check(scope?.applicationId===applicationId && scope.environment===environment && scope.streamId===streamId);
    let count=0, remaining=maxBytes;
    async function* visit(path,name,selection,depth,device) {
      check(depth<=64 && Buffer.byteLength(name)<=4096);
      if (depth) check(++count<=maxEntries);
      const before=await lstat(path,statOptions);
      const dir=before.isDirectory();
      check(!depth ? dir && same(before,device) : before.dev===device);
      check(dir ? selection!==null : before.isFile() && before.nlink===1n && !selection);
      const flags=fs.O_RDONLY|fs.O_NOFOLLOW|fs.O_NONBLOCK|(dir?fs.O_DIRECTORY:0);
      const handle=await open(path,flags);
      try {
        check(same(before,await handle.stat(statOptions)));
        const size=dir?0:Number(before.size);
        check(size<=remaining && size<8*1024**3);
        if (depth) yield* metadata(name,dir?'5':'0',size,Number(before.mtimeNs/1000000000n),count);
        if (dir) {
          const base='/proc/self/fd/'+handle.fd;
          const child = (part,subset) => visit(base+'/'+part,name?name+'/'+part:part,subset,depth+1,before.dev);
          if (selection) {
            for (const [part,subset] of selection) yield* child(part,subset);
          } else {
            const entries=await opendir(base,{encoding:'buffer'});
            for await (const item of entries) {
              const part=item.name.toString();
              check(component(part) && Buffer.from(part).equals(item.name));
              yield* child(part,undefined);
            }
          }
        } else {
          for (let left=size;left>0;) {
            const piece=Buffer.alloc(Math.min(left,65536));
            const {bytesRead}=await handle.read(piece);
            check(bytesRead>0);
            left-=bytesRead;
            yield piece.subarray(0,bytesRead);
          }
          if (pad(size)) yield Buffer.alloc(pad(size));
        }
        check(same(before,await handle.stat(statOptions)) && same(before,await lstat(path,statOptions)));
      } finally { await handle.close(); }
    }
    try {
      // Pin the root identity across the canonical-path check and descriptor open.
      const root=await lstat(rootDir,statOptions);
      check(await realpath(rootDir)===rootDir && root.isDirectory());
      for await (const part of visit(rootDir,'',selected.size?selected:undefined,0,root)) {
        remaining-=part.length;
        check(remaining>=1024);
        yield part;
      }
      check(await realpath(rootDir)===rootDir && same(root,await lstat(rootDir,statOptions)));
      yield Buffer.alloc(1024);
    } catch { throw Error('File archive incomplete'); }
  }
  return Object.freeze({kind,streamId,open:archive});
}
