import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,link,symlink,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash,randomBytes} from 'node:crypto';
import {createFileArchiveSource} from '../packages/backup-core/file-archive-source.js';
import {createQueuedBackupProducer} from '../packages/backup-core/queued-producer.js';
import {createBackupChunkCodec} from '../packages/backup-core/encrypted-chunks.js';
import {createBackupManifestCodec} from '../packages/backup-core/manifest.js';
import {createKeyProvider} from '../packages/security-core/key-provider.js';

const scope={applicationId:'demo',environment:'test',backupId:'1'.repeat(64)};
const profile={...scope,streamId:'2'.repeat(64)};
const run=(name,fn)=>test(name,{skip:process.platform!=='linux'},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'archive-'));
  try {
    await mkdir(dir+'/input');
    return await fn(dir+'/input',dir);
  } finally {await rm(dir,{recursive:true,force:true});}
});
async function collect(source) {
  const parts=[];
  for await (const part of source.open(profile)) parts.push(part);
  return Buffer.concat(parts);
}

run('queued file and configuration archives decrypt and extract with tar',async(rootDir,dir)=>{
  const photo=randomBytes(4200000);
  const filename='Фото/'+ 'a'.repeat(110)+'.jpg';
  await mkdir(rootDir+'/Фото');
  await mkdir(rootDir+'/empty');
  await writeFile(rootDir+'/'+filename,photo);
  await writeFile(rootDir+'/zero','');
  await mkdir(dir+'/settings');
  await writeFile(dir+'/settings/app.json','{"mode":"test"}');
  await writeFile(dir+'/settings/.env','excluded');
  const sources=[
    createFileArchiveSource({...profile,rootDir}),
    createFileArchiveSource({...profile,streamId:'3'.repeat(64),rootDir:dir+'/settings',kind:'configuration',paths:['app.json']})
  ];
  const chunkCodec=createBackupChunkCodec({keyProvider:createKeyProvider({activeKeyId:'key',resolveKey:()=>Buffer.alloc(32,8)})});
  const manifestCodec=createBackupManifestCodec({chunkCodec});
  const chunks=new Map();
  let pinned;
  const capture=createQueuedBackupProducer({chunkCodec,manifestCodec,authorize:()=>true,
    catalog:{reserveId:()=>true,pinManifest:v=>{pinned=v;return true;}},
    spool:{enqueue(v){
      chunks.set(v.objectId,v.bytes);
      const jobId=createHash('sha256').update(JSON.stringify(['shared-platform-backup-retry',1,v.applicationId,v.environment,v.backupId,v.target,v.streamId,v.index])).digest('hex');
      return {jobId,status:'queued'};
    }}
  });
  const result=await capture({...scope,targets:['disk'],sources});
  assert.equal(result.status,'staged');
  assert.equal(result.chunkCount,3);
  const manifest=manifestCodec.open(pinned);
  for(const {kind,streamId,chunks:refs} of manifest.streams){
    const out=dir+'/'+kind;
    await mkdir(out);
    const input=Buffer.concat(refs.map((ref,index)=>chunkCodec.decrypt({...scope,streamId,index,bytes:chunks.get(ref.objectId)})));
    execFileSync('tar',['-xf','-','-C',out],{input});
  }
  assert.deepEqual(await readFile(dir+'/files/'+filename),photo);
  assert.deepEqual(await readdir(dir+'/files/empty'),[]);
  assert.equal((await readFile(dir+'/files/zero')).length,0);
  assert.deepEqual(await readdir(dir+'/configuration'),['app.json']);
  assert.equal(await readFile(dir+'/configuration/app.json','utf8'),'{"mode":"test"}');
});

run('reject scope confusion, unsafe selection, links, mutation and exhausted budgets',async(rootDir,dir)=>{
  const make=options=>createFileArchiveSource({...profile,rootDir,...options});
  for (const paths of [undefined,[],['../x'],['/x'],['a','a/b'],['.'],['a//b']])
    assert.throws(()=>make({kind:'configuration',paths}));
  await assert.rejects(make().open({...profile,applicationId:'other'}).next());
  await writeFile(rootDir+'/item','data');
  await assert.rejects(collect(make({maxBytes:1024})));
  const it=make().open(profile);
  await it.next();
  await writeFile(rootDir+'/item','changed');
  await assert.rejects(async()=>{for await(const part of it) void part;},/incomplete/);
  await link(rootDir+'/item',dir+'/alias');
  await assert.rejects(collect(make()));
  await rm(dir+'/alias');
  await symlink(dir,rootDir+'/outside');
  await assert.rejects(collect(make()));
  await assert.rejects(collect(make({paths:['outside/item']})));
  await rm(rootDir+'/outside');
  await mkdir(rootDir+'/more');
  await assert.rejects(collect(make({maxEntries:1})));
});
