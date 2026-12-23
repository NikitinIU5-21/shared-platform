import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createAccountLinkService} from '../packages/crm-core/account-link-service.js';
test('verified account linking checks exact scope and authorization before persistence',async()=>{
 const ctx={workspaceId:'studio',actorId:'staff'};
 let writes=0,checks=0,verifyCalls=0,allow=true,evidencePatch={};
 const service=createAccountLinkService({applicationId:'music',store:{async linkVerified(s){writes++;return s}},authorize:s=>{checks++;return allow&&s.actorId==='staff'},verifyEvidence:s=>{verifyCalls++;return {...s,verified:true,...evidencePatch}}});
 await assert.rejects(service.link({...ctx,actorId:'guest'},'contact','account','proof'),/denied/);
 assert.equal(verifyCalls,0);assert.equal(writes,0);
 for(const k of ['applicationId','workspaceId','actorId','contactId','accountId','evidenceId']){
  evidencePatch={[k]:'foreign'};
  await assert.rejects(service.link(ctx,'contact','account','proof'),/evidence rejected/);
 }
 evidencePatch={verified:false};
 await assert.rejects(service.link(ctx,'contact','account','proof'),/evidence rejected/);
 assert.equal(writes,0);
 evidencePatch={};const before=checks;
 const row=await service.link(ctx,'contact','account','proof');
 assert.equal(checks-before,2);assert.equal(row.applicationId,'music');assert.equal(writes,1);
 allow=false;await assert.rejects(service.link(ctx,'contact','account','proof'),/denied/);
 assert.equal(writes,1);
});
test('revoked permission after verification prevents write',async()=>{
 let allowed=true;
 const service=createAccountLinkService({applicationId:'music',store:{linkVerified(){assert.fail('unexpected write')}},authorize:()=>allowed,verifyEvidence:s=>{allowed=false;return {...s,verified:true}}});
 await assert.rejects(service.link({workspaceId:'studio',actorId:'staff'},'contact','account','proof'),/denied/);
});
