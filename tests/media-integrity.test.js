import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {encryptBytes} from '../packages/security-core/index.js';
import {createKeyProvider} from '../packages/security-core/key-provider.js';
import {createFilesystemMediaObjectStore} from '../packages/media-core/filesystem-store.js';
import {createMediaIntegrityInspector} from '../packages/media-core/integrity.js';
test('filesystem media integrity verifies authenticated bytes, pending targets and corruption',async()=>{
  const root=await mkdtemp(join(tmpdir(),'media-inspect-'));
  const applicationId='app',objectId='7f4e3b2a-1c9d-4f6e-8a7b-1234567890ab',ownerId='owner';
  const context={applicationId,objectId,ownerId},bytes=Buffer.from('89504e470d0a1a0a00000000','hex'),key=Buffer.alloc(32,7);
  const keys=createKeyProvider({activeKeyId:'new',resolveKey:id=>['old','new'].includes(id)?key:null});
  const objects=createFilesystemMediaObjectStore({rootDir:root});
  let row={...context,keyId:'old',status:'active',sizeBytes:bytes.length,mimeType:'image/png'};
  const inspect=createMediaIntegrityInspector({applicationId,metadataStore:{find:()=>row},objectStore:objects,keyProvider:keys,authorize:s=>s.actor==='admin'});
  const request={objectId,keyId:'old',actor:'admin'};
  const seal=(keyId,ctx=context)=>encryptBytes(bytes,{key,keyId,context:ctx});
  try{
    await assert.rejects(inspect({...request,actor:'guest'}),/denied/);
    assert.equal((await inspect(request)).status,'object_missing');
    await objects.put({...context,envelope:seal('old')});
    assert.deepEqual(await inspect(request),{status:'verified',verified:true,usesKey:true});
    row={...row,rotationTargetKeyId:'new'};
    await objects.replace({...context,envelope:seal('new')});
    assert.deepEqual(await inspect(request),{status:'pending',verified:true,usesKey:false});
    await objects.replace({...context,envelope:seal('new',{...context,ownerId:'other'})});
    assert.deepEqual(await inspect(request),{status:'authentication_failed',verified:false,usesKey:null});
    await objects.replace({...context,envelope:seal('other')});
    assert.equal((await inspect(request)).status,'key_mismatch');
    row=null;assert.equal((await inspect(request)).status,'metadata_missing');
  }finally{await rm(root,{recursive:true,force:true});}
});
