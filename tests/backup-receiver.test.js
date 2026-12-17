import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,rmSync,realpathSync,chmodSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {startBackupReceiver} from '../packages/backup-core/receiver.js';
import {createFilesystemBackupStorage} from '../packages/backup-core/filesystem-store.js';
const hash=v=>createHash('sha256').update(v).digest('hex');
test('receiver binds token to app/environment and verifies actual filesystem writes',async()=>{
  const root=mkdtempSync(join(realpathSync(tmpdir()),'receiver-'));chmodSync(root,0o700);
  let server,allowed=true;
  const write='1'.repeat(64),read='2'.repeat(64),other='3'.repeat(64),scope={applicationId:'app',environment:'test'};
  try{
    server=await startBackupReceiver({store:createFilesystemBackupStorage({rootDir:root}),credentials:[{...scope,tokenHash:hash(write),write:true,read:false},{...scope,tokenHash:hash(read),write:false,read:true},{...scope,applicationId:'other',tokenHash:hash(other),write:false,read:true}],authorize:()=>allowed});
    assert.equal(server.address().address,'127.0.0.1');
    const bytes=Buffer.from('synthetic opaque bytes'),url='http://127.0.0.1:'+server.address().port+'/v1/chunks/'+'a'.repeat(64)+'/'+hash(bytes)+'/'+bytes.length;
    const get=token=>fetch(url,{headers:{Authorization:'Bearer '+token}});
    const put=(token,data=bytes)=>fetch(url,{method:'PUT',headers:{Authorization:'Bearer '+token,'Content-Type':'application/octet-stream'},body:data});
    assert.equal((await put(read)).status,403);
    assert.equal((await get(write)).status,403);
    assert.equal((await put(write,Buffer.alloc(bytes.length))).status,400);
    assert.equal((await put(write)).status,201);
    assert.equal((await put(write)).status,200);
    const res=await get(read);assert.equal(res.status,200);assert.deepEqual(Buffer.from(await res.arrayBuffer()),bytes);
    assert.equal((await get(other)).status,503);
    assert.equal((await get('4'.repeat(64))).status,403);
    assert.equal((await fetch(url+'?x=1',{headers:{Authorization:'Bearer '+read}})).status,404);
    allowed=false;assert.equal((await get(read)).status,403);
  }finally{if(server)await new Promise(ok=>server.close(ok));rmSync(root,{recursive:true,force:true});}
});
