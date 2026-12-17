import test from 'node:test';
import assert from 'node:assert/strict';
import {createKeyDependencyReview} from '../packages/security-core/key-dependency-review.js';
const input={applicationId:'app',environment:'test',purpose:'media',keyId:'old',fenceId:'f',sqlCampaignId:'a'.repeat(64),mediaCampaignId:'b'.repeat(64)};
const envelope={coverage:'shared-envelope-only',sharedEnvelopeChecksClear:true,blockers:[],retirementAuthorized:false};
const counts={contact:{shadow:0},telegram:{},max:{},owner:{mapping:0},idempotency:{candidateJobs:0,untaggedJobs:0},rate:{pendingJobs:0,rateBuckets:0}};
const hmac=(domain,status='historical')=>({coverage:'hmac-metadata-only',domain,status,counts:counts[domain],retirementAuthorized:false});
const base={authorize:()=>true,canMaintain:()=>true,readEnvelope:()=>envelope,readBotRoster:()=>({complete:true,telegram:['2','1'],max:[]}),readHmac:s=>hmac(s.domain)};
test('review covers every declared domain and bot and never authorizes retirement',async()=>{
  const seen=[];
  const inspect=createKeyDependencyReview({...base,readHmac:s=>{assert.equal(s.keyId,input.keyId);assert.equal(s.fenceId,input.fenceId);seen.push([s.domain,s.botId]);return hmac(s.domain,s.domain==='owner'?'active':s.domain==='idempotency'?'dependent':s.domain==='rate'?'not_recorded':'historical');}});
  const r=await inspect(input);
  assert.deepEqual(seen,[['contact',null],['telegram','1'],['telegram','2'],['owner',null],['idempotency',null],['rate',null]]);
  assert.equal(r.botRosterConfirmed,true);assert.equal(r.hmac.length,6);assert.equal(r.hmac[1].counts.historical,2);assert.equal(r.hmac[2].scopes,0);
  assert.deepEqual(r.blockers,['hmacActive','hmacDependent','hmacUnconfirmed']);
  assert.equal(r.retirementAuthorized,false);assert.ok(r.remainingChecks.includes('realBackupRecovery'));
  assert.ok(!JSON.stringify(r).includes('botId'));
});
test('unknown roster and malformed readers cannot appear complete',async()=>{
  const inspect=createKeyDependencyReview({...base,readEnvelope:()=>({...envelope,blockers:['secret']}),readBotRoster:()=>({complete:true,telegram:['1','1'],max:[]}),readHmac:s=>s.domain==='owner'?hmac('contact'):s.domain==='rate'?Promise.reject(Error('secret')):hmac(s.domain,'unregistered')});
  const r=await inspect(input);assert.equal(r.envelope,null);assert.equal(r.botRosterConfirmed,false);assert.ok(r.blockers.includes('envelopeEvidenceUnavailable'));assert.ok(r.blockers.includes('botRosterUnconfirmed'));assert.ok(r.blockers.includes('hmacEvidenceUnavailable'));assert.ok(r.blockers.includes('hmacUnconfirmed'));assert.ok(!JSON.stringify(r).includes('secret'));
});
test('loss of maintenance fence aborts before further reads',async()=>{
  let allow=true;
  const inspect=createKeyDependencyReview({...base,canMaintain:()=>allow,readEnvelope:()=>{allow=false;return envelope;},readBotRoster:()=>{throw Error('must not run');}});
  await assert.rejects(inspect(input),/denied/);
});
