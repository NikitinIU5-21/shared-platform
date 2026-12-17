import {createHmac} from 'node:crypto';
import {lifecycleScope} from './key-lifecycle.js';
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=v=>typeof v==='string'&&v.length>=1&&v.length<=128&&!/[^\x21-\x7e]/.test(v);
const specs={
 contact:{marker:'contact-lookup-staging-v1',table:'shared_auth_contact_lookup_campaigns',fields:'source_tag,target_tag,active_index,consolidation_state,consolidation_total,consolidation_moved',counts:[['shadow','shared_auth_contact_lookup_shadow','']]},
 telegram:{marker:'bot-lookup-rotation-v1',table:'shared_bot_lookup_rotations',fields:'source_tag,target_tag,state,phase,total,moved',counts:[]},
 max:{marker:'bot-lookup-rotation-v1',table:'shared_bot_lookup_rotations',fields:'source_tag,target_tag,state,phase,total,moved',counts:[]},
 owner:{marker:'notification-owner-key-v1',table:'shared_notification_owner_rotations',fields:'source_tag,target_tag,state,owned_jobs,prefs,moved_jobs,moved_prefs',counts:[['mapping','shared_notification_owner_rotation_map','']]},
 idempotency:{marker:'notification-idempotency-key-v1',table:'shared_notification_idempotency_keys',fields:'active_tag,previous_tag',counts:[['candidateJobs','shared_notification_jobs',' AND idempotency_key_tag=$2'],['untaggedJobs','shared_notification_jobs',' AND idempotency_key_tag IS NULL']]},
 rate:{marker:'notification-rate-key-v1',table:'shared_notification_rate_keys',fields:'active_tag',counts:[['pendingJobs','shared_notification_jobs'," AND status IN ('queued','retry','processing')"],['rateBuckets','shared_notification_rate_limits','']]}
};
const nat=v=>typeof v==='string'&&/^(0|[1-9][0-9]*)$/.test(v)&&Number.isSafeInteger(Number(v));
function equalCounts(a,b){if(!nat(String(a))||!nat(String(b)))throw Error('Invalid HMAC progress');return String(a)===String(b);}
export function classifyHmacDependency(domain,row,tag,counts){
  if(!Object.hasOwn(specs,domain)||!hex(tag))throw Error('Invalid HMAC diagnostic');
  if(!row)return 'unregistered';
  if(domain==='idempotency'||domain==='rate'){
    if(!hex(row.active_tag)||(domain==='idempotency'&&row.previous_tag!==null&&!hex(row.previous_tag)))throw Error('Invalid HMAC state');
    if(row.active_tag===tag)return 'active';
    if(domain==='idempotency'&&(row.previous_tag===tag||counts.candidateJobs>0))return 'dependent';
    return domain==='idempotency'&&(row.previous_tag!==null||counts.untaggedJobs>0)?'uncertain':'not_recorded';
  }
  if(!hex(row.source_tag)||!hex(row.target_tag)||row.source_tag===row.target_tag)throw Error('Invalid HMAC state');
  let done;
  if(domain==='contact'){
    if(!['source','target'].includes(row.active_index)||!['none','running','done'].includes(row.consolidation_state))throw Error('Invalid HMAC state');
    done=row.active_index==='target'&&row.consolidation_state==='done'&&equalCounts(row.consolidation_total,row.consolidation_moved)&&counts.shadow===0;
  }else if(domain==='owner'){
    if(!['staging','running','done'].includes(row.state))throw Error('Invalid HMAC state');
    done=row.state==='done'&&equalCounts(row.owned_jobs,row.moved_jobs)&&equalCounts(row.prefs,row.moved_prefs)&&counts.mapping===0;
  }else{
    if(!['running','done'].includes(row.state)||!['bindings','attempts','complete'].includes(row.phase))throw Error('Invalid HMAC state');
    done=row.state==='done'&&row.phase==='complete'&&equalCounts(row.total,row.moved);
  }
  if(row.target_tag===tag)return done?'active':'dependent';
  if(row.source_tag===tag)return done?'historical':'dependent';
  return done?'not_recorded':'uncertain';
}
// Candidate key material is supplied by a trusted offline operator, never from a web request.
export function createPostgresHmacDependencyInventory({pool,authorize,canMaintain,resolveCandidate}={}){
  if(typeof pool?.query!=='function'||![authorize,canMaintain,resolveCandidate].every(f=>typeof f==='function'))throw Error('Invalid HMAC inventory configuration');
  return async function inspect(input={}){
    const c=lifecycleScope(input),domain=input.domain;
    if(!Object.hasOwn(specs,domain)||!id(input.keyId)||!id(input.fenceId))throw Error('Invalid HMAC inventory scope');
    const bot=domain==='telegram'||domain==='max';
    if(bot?(typeof input.botId!=='string'||!/^[1-9][0-9]{0,15}$/.test(input.botId)):input.botId!=null)throw Error('Invalid bot scope');
    const scope={...c,domain,keyId:input.keyId,fenceId:input.fenceId,botId:input.botId??null,actor:input.actor,action:'hmac_dependency_inventory'};
    async function gate(){if(await authorize({...scope})!==true||await canMaintain({...scope})!==true)throw Error('HMAC inventory denied');}
    await gate();
    const key=await resolveCandidate({...scope});
    if(!Buffer.isBuffer(key)||key.length<32||key.length>4096)throw Error('HMAC key unavailable');
    const local=Buffer.from(key);let tag;
    try{tag=createHmac('sha256',local).update([specs[domain].marker,c.applicationId,...(bot?[domain,input.botId]:[])].join('\0')).digest('hex');}finally{local.fill(0);}
    const s=specs[domain],args=bot?[c.applicationId,domain,input.botId]:[c.applicationId];
    await gate();
    const rows=(await pool.query('SELECT '+s.fields+' FROM '+s.table+' WHERE application_id=$1'+(bot?' AND channel=$2 AND bot_id=$3':''),args)).rows;
    if(rows.length>1)throw Error('Invalid HMAC state');
    const counts={};
    for(const [name,table,filter] of s.counts){
      await gate();
      const row=(await pool.query('SELECT count(*)::text AS n FROM '+table+' WHERE application_id=$1'+filter,filter.includes('$2')?[c.applicationId,tag]:[c.applicationId])).rows[0];
      if(!nat(row?.n))throw Error('Invalid HMAC count');counts[name]=Number(row.n);
    }
    await gate();
    return {coverage:'hmac-metadata-only',domain,status:classifyHmacDependency(domain,rows[0],tag,counts),counts,retirementAuthorized:false};
  };
}
