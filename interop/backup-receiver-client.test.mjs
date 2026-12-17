import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtempSync,realpathSync,chmodSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {startBackupReceiver} from '../packages/backup-core/receiver.js';
import {createBackupReceiverClient} from '../packages/backup-core/receiver-client.js';
import {createFilesystemBackupStorage} from '../packages/backup-core/filesystem-store.js';
const exec=promisify(execFile),hash=v=>createHash('sha256').update(v).digest('hex');
test('Node and PHP clients exchange verified chunks through the same receiver',async()=>{
  const root=mkdtempSync(join(realpathSync(tmpdir()),'receiver-client-'));chmodSync(root,0o700);
  let server;
  try{
    const token='a'.repeat(64),scope={applicationId:'app',environment:'test'},bytes=Buffer.from('synthetic interoperability fixture');
    server=await startBackupReceiver({store:createFilesystemBackupStorage({rootDir:root}),credentials:[{...scope,tokenHash:hash(token),read:true,write:true}],authorize:()=>true});
    const origin='http://127.0.0.1:'+server.address().port,c={...scope,backupId:'b'.repeat(64),objectId:hash(bytes),size:bytes.length,maxBytes:bytes.length,bytes};
    const client=createBackupReceiverClient({...scope,origin,token});
    assert.equal(await client.put(c),'stored');assert.equal(await client.put(c),'exists');
    assert.deepEqual(await client.get(c),bytes);
    await assert.rejects(client.get({...c,applicationId:'foreign'}),/location/);
    const wrong=createBackupReceiverClient({...scope,origin,token:'c'.repeat(64)});
    await assert.rejects(wrong.get(c),/unavailable/);
    assert.throws(()=>createBackupReceiverClient({...scope,origin:'http://example.org',token}),/Secure/);
    const php=await exec('php',['php/backup-core/tests/receiver-client.php',origin,token],{timeout:15000});
    assert.equal(php.stdout.trim(),'PHP receiver client passed');
  }finally{if(server)await new Promise(ok=>server.close(ok));rmSync(root,{recursive:true,force:true});}
});
