import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createStreamExport} from '@nikitiniu5-21/auth-core/stream-export';
import {createKeyProvider} from '@nikitiniu5-21/security-core/key-provider';
test('large standard TAR, independently authenticated ordered chunks, interrupted build and read',async()=>{
  let state=null,parts=[],revoked=false;
  const store={begin:async c=>{state={...c,ready:false};parts=[];return true;},append:async c=>{parts.push(c);return true;},finish:async c=>{state={...c,ready:true,expiresAt:1000};return state;},read:async c=>state?.ready&&c.subjectId===state.subjectId&&c.archiveId===state.archiveId&&!revoked?state:null,readChunk:async c=>!revoked?parts[c.index]??null:null,prune:async()=>1};
  const keyProvider=createKeyProvider({activeKeyId:'k1',resolveKey:()=>Buffer.alloc(32,7)});
  const base={applicationId:'app',store,keyProvider,authorize:c=>c.context==='trusted',providers:{app:async function*(){for(let i=0;i<3;i++)yield {name:'file'+i+'.bin',bytes:Buffer.alloc(3*1048576,65+i)};}}};
  const svc=createStreamExport(base),input={subjectId:'owner',context:'trusted'};
  const a=await svc.create(input);assert.ok(a.sizeBytes>8*1048576);assert.equal(a.chunkCount,10);
  const collect=async()=>{const d=await svc.download({...input,archiveId:a.archiveId});const buffers=[];for await(const p of d.body)buffers.push(p);return Buffer.concat(buffers);};
  const bytes=await collect();assert.equal(bytes.length,a.sizeBytes);
  const tar=spawnSync('tar',['-tf','-'],{input:bytes,encoding:'utf8'});assert.equal(tar.status,0,tar.stderr);assert.deepEqual(tar.stdout.trim().split('\n'),['app/file0.bin','app/file1.bin','app/file2.bin','manifest.json']);
  const old=parts[0];parts[0]=parts[1];await assert.rejects(collect());parts[0]=old;
  const d=await svc.download({...input,archiveId:a.archiveId});const iterator=d.body[Symbol.asyncIterator]();assert.equal((await iterator.next()).value.length,1048576);revoked=true;await assert.rejects(iterator.next(),/unavailable/);revoked=false;
  await assert.rejects(createStreamExport({...base,maxBytes:4096}).create(input),/size limit/);assert.equal(state.ready,false);
});
