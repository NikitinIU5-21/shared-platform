import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createContactPointCodec} from '../packages/crm-core/contact-point-codec.js';
test('CRM protected contact point authorization and binding',async()=>{
 const key=randomBytes(32);let reads=0;
 const keyProvider={getKey:async id=>{reads++;if(id!=='fixture-key')throw Error('Unknown key');return key;}};
 const make=applicationId=>createContactPointCodec({applicationId,keyProvider,authorize:r=>r.actorId==='staff'});
 const codec=make('app-a');
 const r={workspaceId:'studio-a',contactId:'contact-a',pointId:'point-a',actorId:'staff',kind:'email'};
 const value='synthetic@example.invalid';
 const envelope=await codec.seal(r,value,'fixture-key');
 assert.equal(await codec.open(r,envelope),value);
 assert.notEqual((await codec.seal(r,value,'fixture-key')).iv,envelope.iv);
 const before=reads;
 await assert.rejects(codec.seal({...r,applicationId:'app-b'},value,'fixture-key'),/application mismatch/);
 await assert.rejects(codec.open({...r,applicationId:'app-b'},envelope),/application mismatch/);
 assert.equal(reads,before);
 assert.equal(await codec.open({...r,applicationId:'app-a'},envelope),value);
 const afterMatch=reads;
 await assert.rejects(codec.open({...r,actorId:'guest'},envelope),/denied/);
 assert.equal(reads,afterMatch);
 for(const patch of [{workspaceId:'studio-b'},{contactId:'contact-b'},{pointId:'point-b'},{kind:'phone'}])await assert.rejects(codec.open({...r,...patch},envelope));
 await assert.rejects(make('app-b').open(r,envelope));
 const tag=Buffer.from(envelope.tag,'base64');tag[0]^=1;
 await assert.rejects(codec.open(r,{...envelope,tag:tag.toString('base64')}));
 await assert.rejects(codec.seal(r,'x'.repeat(1025),'fixture-key'));
 await assert.rejects(codec.open(r,{...envelope,keyId:'missing'}));
 assert.equal(await codec.open(r,envelope),value);
});

test('protected display names are bound to contact and field',async()=>{
 const key=randomBytes(32);
 const codec=createContactPointCodec({applicationId:'fixture',keyProvider:{getKey:async()=>key},authorize:r=>r.actorId==='staff'});
 const scope={workspaceId:'studio',contactId:'contact-a',pointId:'name-a',actorId:'staff',kind:'displayName'};
 const name='Synthetic Student 🎵';
 const envelope=await codec.seal(scope,name,'fixture-key');
 assert.equal(await codec.open(scope,envelope),name);
 assert.equal(JSON.stringify(envelope).includes(name),false);
 for(const patch of [{contactId:'contact-b'},{pointId:'name-b'},{workspaceId:'other'},{kind:'email'},{actorId:'guest'}]){
  await assert.rejects(codec.open({...scope,...patch},envelope));
 }
});

test('protected contact codec rejects malformed Unicode instead of replacing it',async()=>{
 const codec=createContactPointCodec({applicationId:'fixture',keyProvider:{getKey:async()=>randomBytes(32)},authorize:()=>true});
 const scope={workspaceId:'studio',contactId:'contact',pointId:'name',actorId:'staff',kind:'displayName'};
 await assert.rejects(codec.seal(scope,'broken\uD800','fixture-key'),/Invalid contact point value/);
});
