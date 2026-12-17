import {lifecycleScope} from './key-lifecycle.js';
import {SQL_INVENTORY_SOURCES as sources} from './postgres-paged-sql-inventory.js';
const id=(v,max)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
const campaign=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const nat=v=>Number.isSafeInteger(v)&&v>=0;
const decimal=v=>typeof v==='string'&&/^(0|[1-9][0-9]*)$/.test(v)&&v.length<=16&&Number.isSafeInteger(Number(v));
function indexed(rows,names){
  if(!Array.isArray(rows)||rows.length!==names.length)throw Error('Invalid inventory report');
  const out=new Map();
  for(const row of rows){if(!names.includes(row?.source)||out.has(row.source))throw Error('Invalid inventory report');out.set(row.source,row);}
  return out;
}
export function summarizeSharedEnvelopeInventory({metadata,sql,media}={}){
  const blockers=new Set();
  const flag=(name,condition)=>{if(condition)blockers.add(name);};
  try{
    if(metadata?.coverage!=='partial'||metadata.authenticated!==false)throw Error('Invalid metadata report');
    const m=indexed(metadata.counts,[...sources,'mediaCurrent','mediaPending']);
    for(const c of m.values()){
      if(!['total','matches','unknown'].every(k=>decimal(c[k]))||BigInt(c.matches)+BigInt(c.unknown)>BigInt(c.total))throw Error('Invalid metadata counts');
      flag('metadataReferences',c.matches!=='0');flag('metadataUnknown',c.unknown!=='0');
    }
    if(sql?.coverage!=='partial'||sql.retirementAuthorized!==false||sql.phase!=='complete'){
      blockers.add('sqlIncomplete');
    }else{
      const s=indexed(sql.counts,sources);
      for(const c of s.values()){
        if(!['total','verified','matches','unknown'].every(k=>nat(c[k]))||c.total-c.verified!==c.unknown||c.matches>c.verified)throw Error('Invalid SQL counts');
        flag('sqlUnknown',c.unknown!==0);flag('sqlReferences',c.matches!==0);
        const raw=m.get(c.source);
        flag('sqlCountMismatch',String(c.total)!==raw.total||String(c.matches)!==raw.matches);
      }
      if(sql.complete!==[...s.values()].every(c=>c.unknown===0))throw Error('Invalid SQL completion');
    }
    if(media?.retirementAuthorized!==false||media.phase!=='complete'){
      blockers.add('mediaIncomplete');
    }else{
      const c=media.counts,f=media.filesystem;
      if(!c||!f||!['metadata','matched','missing','verified','pending','failed','usesKey'].every(k=>nat(c[k]))||!['files','temporary','unexpected'].every(k=>nat(f[k]))||!nat(media.orphan)||c.metadata-c.matched!==c.missing||c.matched-c.verified!==c.failed||c.pending>c.verified||c.usesKey>c.verified||f.files-c.matched!==media.orphan)throw Error('Invalid media counts');
      const clean=[media.orphan,f.temporary,f.unexpected,c.missing,c.pending,c.failed].every(n=>n===0);
      if(media.clean!==clean)throw Error('Invalid media completion');
      flag('mediaUnclean',!clean);flag('mediaReferences',c.usesKey!==0);
      flag('mediaCountMismatch',String(c.metadata)!==m.get('mediaCurrent').total||m.get('mediaPending').total!=='0'||String(c.usesKey)!==m.get('mediaCurrent').matches);
    }
  }catch{blockers.add('invalidEvidence');}
  return {coverage:'shared-envelope-only',sharedEnvelopeChecksClear:blockers.size===0,blockers:[...blockers],retirementAuthorized:false};
}
// Readers must load the actual pinned reports under the same uninterrupted host fence.
// This is diagnostic only; not a retirement preflight or evidence of complete dependencies.
export function createCombinedKeyInventory({readMetadata,readSql,readMedia,authorize,canMaintain}={}){
  if(![readMetadata,readSql,readMedia,authorize,canMaintain].every(f=>typeof f==='function'))throw Error('Invalid combined inventory configuration');
  return async function inspect(input={}){
    const c=lifecycleScope(input);
    if(!id(input.keyId,128)||!id(input.fenceId,128)||!campaign(input.sqlCampaignId)||!campaign(input.mediaCampaignId))throw Error('Invalid combined inventory scope');
    const scope={...c,keyId:input.keyId,fenceId:input.fenceId,sqlCampaignId:input.sqlCampaignId,mediaCampaignId:input.mediaCampaignId,actor:input.actor,action:'combined_key_inventory'};
    async function gate(){if(await authorize({...scope})!==true||await canMaintain({...scope})!==true)throw Error('Combined inventory denied');}
    await gate();
    let metadata,sql,media;
    try{metadata=await readMetadata({...scope});}catch{metadata=null;}
    await gate();
    try{sql=await readSql({...scope});}catch{sql=null;}
    await gate();
    try{media=await readMedia({...scope});}catch{media=null;}
    await gate();
    return summarizeSharedEnvelopeInventory({metadata,sql,media});
  };
}
