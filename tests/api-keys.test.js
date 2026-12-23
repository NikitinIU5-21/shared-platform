import test from 'node:test';
import assert from 'node:assert/strict';
import {createApiKeyService} from '../packages/api-core/api-keys.js';
test('key lifecycle, scope, expiration and revocation',async()=>{
 const rows=new Map(),index=(s,id)=>JSON.stringify([s.applicationId,s.workspaceId,id]);
 const store={insert:(s,r)=>rows.set(index(s,r.id),r),get:(s,id)=>rows.get(index(s,id)),revoke:(s,id)=>{const r=rows.get(index(s,id));if(r)r.revoked=true;}};
 let time=100;const config={store,authorize:(_,p)=>p!=='admin',now:()=>time};
 const api=createApiKeyService({...config,applicationId:'app'}),ctx={workspaceId:'w',actorId:'a'};
 const issued=await api.issue(ctx,{permissions:['read'],expiresAt:200});
 assert.equal(rows.values().next().value.digest.length,64);assert.ok(!JSON.stringify([...rows.values()]).includes(issued.key.split('.')[1]));
 assert.equal((await api.verify('w',issued.key,'read')).actorId,'a');
 assert.equal(await api.verify('other',issued.key,'read'),null);
 assert.equal(await createApiKeyService({...config,applicationId:'other'}).verify('w',issued.key,'read'),null);
 assert.equal(await api.verify('w',issued.key,'write'),null);
 assert.equal(await api.verify('w',issued.id+'.'+'0'.repeat(64),'read'),null);
 await assert.rejects(api.issue(ctx,{permissions:['admin'],expiresAt:200}),/forbidden/);
 time=200;assert.equal(await api.verify('w',issued.key,'read'),null);
 time=100;await api.revoke(ctx,issued.id);assert.equal(await api.verify('w',issued.key,'read'),null);
});
