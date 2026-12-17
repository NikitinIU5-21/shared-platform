import test from 'node:test';
import assert from 'node:assert/strict';
import {createCombinedKeyInventory,summarizeSharedEnvelopeInventory as summarize} from '../packages/security-core/combined-key-inventory.js';
import {SQL_INVENTORY_SOURCES as sources} from '../packages/security-core/postgres-paged-sql-inventory.js';
const fixture=()=>({
  metadata:{coverage:'partial',authenticated:false,counts:[...sources,'mediaCurrent','mediaPending'].map(source=>({source,total:source==='mediaPending'?'0':'1',matches:'0',unknown:'0'}))},
  sql:{coverage:'partial',phase:'complete',complete:true,retirementAuthorized:false,counts:sources.map(source=>({source,total:1,verified:1,matches:0,unknown:0}))},
  media:{phase:'complete',retirementAuthorized:false,counts:{metadata:1,matched:1,missing:0,verified:1,pending:0,failed:0,usesKey:0},filesystem:{files:1,temporary:0,unexpected:0},orphan:0,clean:true}
});
test('combined report is conservative and never authorizes retirement',()=>{
  let f=fixture();assert.deepEqual(summarize(f),{coverage:'shared-envelope-only',sharedEnvelopeChecksClear:true,blockers:[],retirementAuthorized:false});
  f=fixture();f.sql.counts[0].matches=1;assert.ok(summarize(f).blockers.includes('sqlCountMismatch'));
  f=fixture();f.metadata.counts[0].unknown='1';assert.ok(summarize(f).blockers.includes('metadataUnknown'));
  f=fixture();f.media.counts.usesKey=1;assert.ok(summarize(f).blockers.includes('mediaReferences'));assert.ok(summarize(f).blockers.includes('mediaCountMismatch'));
  f=fixture();f.media.filesystem.files=2;f.media.orphan=1;f.media.clean=false;assert.ok(summarize(f).blockers.includes('mediaUnclean'));
  f=fixture();f.sql.phase='scanning';assert.ok(summarize(f).blockers.includes('sqlIncomplete'));
  f=fixture();f.metadata.counts.pop();assert.ok(summarize(f).blockers.includes('invalidEvidence'));
  f=fixture();f.sql.counts[0].unknown=1;assert.ok(summarize(f).blockers.includes('invalidEvidence'));
});
test('combined readers receive pinned scope and deny after fence loss',async()=>{
  const f=fixture(),input={applicationId:'app',environment:'test',purpose:'media',keyId:'old',fenceId:'f',sqlCampaignId:'a'.repeat(64),mediaCampaignId:'b'.repeat(64)};
  let allowed=true,seen=0;
  const inspect=createCombinedKeyInventory({authorize:()=>true,canMaintain:()=>allowed,readMetadata:s=>{assert.equal(s.sqlCampaignId,input.sqlCampaignId);seen++;return f.metadata;},readSql:()=>{seen++;return f.sql;},readMedia:()=>{seen++;return f.media;}});
  assert.equal((await inspect(input)).sharedEnvelopeChecksClear,true);assert.equal(seen,3);
  const interrupted=createCombinedKeyInventory({authorize:()=>true,canMaintain:()=>allowed,readMetadata:()=>{allowed=false;return f.metadata;},readSql:()=>{throw Error('must not run');},readMedia:()=>f.media});
  await assert.rejects(interrupted(input),/denied/);
});
