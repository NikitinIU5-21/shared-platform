import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createContactService,createMemoryContactStore} from '../packages/crm-core/index.js';
import {createProtectedContactStore} from '../packages/crm-core/protected-contact-store.js';
test('protected store transforms names throughout contact lifecycle',async()=>{
 const raw=createMemoryContactStore();
 // Synthetic codec isolates adapter behavior; cryptography is tested separately.
 const codec={seal:async(s,id,v)=>JSON.stringify([s.workspaceId,id,Buffer.from(v).toString('base64')]),open:async(s,id,v)=>{const [w,c,b]=JSON.parse(v);if(w!==s.workspaceId||c!==id)throw new Error('Scope mismatch');return Buffer.from(b,'base64').toString();}};
 const store=createProtectedContactStore({store:raw,codec});
 const service=createContactService({applicationId:'fixture',store,authorize:()=>true});
 const ctx={workspaceId:'studio',actorId:'staff'};
 const scope={...ctx,applicationId:'fixture'};
 const row=await service.create(ctx,{displayName:'Synthetic Student'});
 assert.equal(row.displayName,'Synthetic Student');
 assert.notEqual((await raw.get(scope,row.id)).displayName,row.displayName);
 assert.equal((await service.get(ctx,row.id)).displayName,row.displayName);
 const next=await service.update(ctx,row.id,1,{displayName:'Updated Student'});
 assert.equal(next.displayName,'Updated Student');
 assert.equal((await service.list(ctx)).entries[0].displayName,next.displayName);
 await assert.rejects(service.update(ctx,row.id,1,{displayName:'Stale'}));
 assert.equal((await service.archive(ctx,row.id,2)).status,'archived');
 assert.equal(await service.get({...ctx,workspaceId:'other'},row.id),null);
});
