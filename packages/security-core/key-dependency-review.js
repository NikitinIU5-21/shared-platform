import {lifecycleScope} from './key-lifecycle.js';
const id=v=>typeof v==='string'&&v.length>=1&&v.length<=128&&!/[^\x21-\x7e]/.test(v);
const campaign=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const bot=v=>typeof v==='string'&&/^[1-9][0-9]{0,15}$/.test(v);
const domains=['contact','telegram','max','owner','idempotency','rate'];
const statuses=['active','dependent','historical','uncertain','not_recorded','unregistered','unavailable'];
const countFields={contact:['shadow'],telegram:[],max:[],owner:['mapping'],idempotency:['candidateJobs','untaggedJobs'],rate:['pendingJobs','rateBuckets']};
const envelopeCodes=['metadataReferences','metadataUnknown','sqlIncomplete','sqlUnknown','sqlReferences','sqlCountMismatch','mediaIncomplete','mediaUnclean','mediaReferences','mediaCountMismatch','invalidEvidence'];
const remainingChecks=Object.freeze(['authenticatedHmacAndReplayEvidence','runtimeKeyIsolation','applicationSpecificDependencies','replicasAndExternalStores','realBackupRecovery','continuousMaintenanceAndAudit']);
function roster(v){
  if(!v||typeof v.complete!=='boolean')return null;
  const result={complete:v.complete};
  for(const domain of ['telegram','max']){
    const ids=v[domain];
    if(!Array.isArray(ids)||ids.length>100)return null;
    const seen=new Set();
    for(const value of ids){if(!bot(value)||seen.has(value))return null;seen.add(value);}
    result[domain]=[...seen].sort();
  }
  return result;
}
function hmacStatus(report,domain){
  if(report?.coverage!=='hmac-metadata-only'||report.domain!==domain||report.retirementAuthorized!==false||!statuses.slice(0,-1).includes(report.status))return 'unavailable';
  const fields=countFields[domain],c=report.counts;
  if(!c||typeof c!=='object'||Array.isArray(c)||Object.keys(c).length!==fields.length||!fields.every(k=>Object.hasOwn(c,k)&&Number.isSafeInteger(c[k])&&c[k]>=0))return 'unavailable';
  if(domain==='idempotency'&&c.candidateJobs>0&&!['active','dependent','unregistered'].includes(report.status))return 'unavailable';
  return report.status;
}
function envelopeResult(report){
  if(report?.coverage!=='shared-envelope-only'||report.retirementAuthorized!==false||typeof report.sharedEnvelopeChecksClear!=='boolean'||!Array.isArray(report.blockers))return null;
  const seen=new Set();
  for(const value of report.blockers){if(!envelopeCodes.includes(value)||seen.has(value))return null;seen.add(value);}
  if(report.sharedEnvelopeChecksClear!==(seen.size===0))return null;
  return {clear:report.sharedEnvelopeChecksClear,blockers:[...seen]};
}
// Diagnostic composition only; never use its output as retirement authorization.
export function createKeyDependencyReview({readEnvelope,readBotRoster,readHmac,authorize,canMaintain}={}){
  if(![readEnvelope,readBotRoster,readHmac,authorize,canMaintain].every(f=>typeof f==='function'))throw Error('Invalid dependency review configuration');
  return async function inspect(input={}){
    const c=lifecycleScope(input);
    if(!id(input.keyId)||!id(input.fenceId)||!campaign(input.sqlCampaignId)||!campaign(input.mediaCampaignId))throw Error('Invalid dependency review scope');
    const scope={...c,keyId:input.keyId,fenceId:input.fenceId,sqlCampaignId:input.sqlCampaignId,mediaCampaignId:input.mediaCampaignId,actor:input.actor,action:'key_dependency_review'};
    async function gate(){if(await authorize({...scope})!==true||await canMaintain({...scope})!==true)throw Error('Dependency review denied');}
    async function read(fn,extra={}){await gate();let result;try{result=await fn({...scope,...extra});}catch{result=null;}await gate();return result;}
    const envelope=envelopeResult(await read(readEnvelope));
    const bots=roster(await read(readBotRoster));
    const blockers=new Set();
    if(!envelope)blockers.add('envelopeEvidenceUnavailable');
    else if(!envelope.clear)blockers.add('envelopeChecksBlocked');
    if(!bots?.complete)blockers.add('botRosterUnconfirmed');
    const hmac=[];
    for(const domain of domains){
      const ids=domain==='telegram'||domain==='max'?(bots?.[domain]??[]):[null];
      const counts=Object.fromEntries(statuses.map(s=>[s,0]));
      for(const botId of ids){
        const status=hmacStatus(await read(readHmac,{domain,botId}),domain);
        counts[status]++;
      }
      if(counts.active)blockers.add('hmacActive');
      if(counts.dependent)blockers.add('hmacDependent');
      if(counts.uncertain||counts.not_recorded||counts.unregistered)blockers.add('hmacUnconfirmed');
      if(counts.unavailable)blockers.add('hmacEvidenceUnavailable');
      hmac.push({domain,scopes:ids.length,counts});
    }
    await gate();
    return {coverage:'shared-key-diagnostic',envelope,hmac,botRosterConfirmed:bots?.complete===true,blockers:[...blockers],remainingChecks:[...remainingChecks],retirementAuthorized:false};
  };
}
