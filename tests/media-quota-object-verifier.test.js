import test from 'node:test';
import assert from 'node:assert/strict';
import {encryptBytes} from '../packages/security-core/index.js';
import {createQuotaObjectVerifier} from '../packages/media-core/quota-object-verifier.js';
test('quota verification binds ciphertext to owner and object and checks size',async()=>{
 const context={applicationId:'app',ownerId:'owner',objectId:'object'};
 const key=Buffer.alloc(32,42),bytes=Buffer.from('synthetic');
 let envelope=encryptBytes(bytes,{key,keyId:'test',context});
 const metadata={...context,keyId:'test',status:'active',sizeBytes:bytes.length};
 const verify=createQuotaObjectVerifier({applicationId:'app',metadataStore:{find:()=>metadata},objectStore:{get:()=>envelope},keyProvider:{getKey:()=>Buffer.from(key)},authorize:s=>s.actor==='admin'});
 const input={ownerId:'owner',objectId:'object',actor:'admin'};
 assert.equal((await verify(input)).authenticated,true);
 await assert.rejects(verify({...input,actor:'guest'}),/denied/);
 metadata.sizeBytes++;await assert.rejects(verify(input),/size mismatch/);metadata.sizeBytes--;
 envelope={...envelope,tag:Buffer.alloc(16).toString('base64')};
 await assert.rejects(verify(input));
});
