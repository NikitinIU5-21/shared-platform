import test from 'node:test';
import assert from 'node:assert/strict';
import {createProviderSecretCodec} from '../packages/api-core/provider-secrets.js';
test('provider token roundtrip and scope binding',async()=>{
 const resolveKey=async id=>{if(id!=='k1')throw Error('private detail');return Buffer.alloc(32,7);};
 const codec=createProviderSecretCodec({applicationId:'music',resolveKey});
 const scope={workspaceId:'w1',provider:'mvsep'};
 const token='synthetic-provider-token';
 const envelope=await codec.seal({...scope,keyId:'k1',token});
 assert.ok(!JSON.stringify(envelope).includes(token));
 assert.equal(await codec.open({...scope,envelope}),token);
 for(const changed of [{workspaceId:'w2'},{provider:'other'}])await assert.rejects(codec.open({...scope,...changed,envelope}),{message:'provider_secret_unavailable'});
 await assert.rejects(createProviderSecretCodec({applicationId:'other',resolveKey}).open({...scope,envelope}),/provider_secret_unavailable/);
 await assert.rejects(codec.open({...scope,envelope:{...envelope,keyId:'unknown'}}),{message:'provider_secret_unavailable'});
 const bytes=Buffer.from(envelope.data,'base64');bytes[0]^=1;
 await assert.rejects(codec.open({...scope,envelope:{...envelope,data:bytes.toString('base64')}}),/provider_secret_unavailable/);
});
