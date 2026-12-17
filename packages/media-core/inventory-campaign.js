const id=(v,max)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
const names=['metadata','matched','missing','verified','pending','failed','usesKey'];
const fsNames=['files','temporary','unexpected'];
const nat=v=>Number.isSafeInteger(v)&&v>=0;
export function inventoryScope(c){
  if(!id(c?.applicationId,256)||!id(c.keyId,128)||!id(c.fenceId,128)||typeof c.campaignId!=='string'||!/^[a-f0-9]{64}$/.test(c.campaignId))throw new TypeError('Invalid inventory campaign scope');
  return {applicationId:c.applicationId,campaignId:c.campaignId,keyId:c.keyId,fenceId:c.fenceId};
}
function counts(v,fields){
  if(!v||!fields.every(k=>nat(v[k])))throw new Error('Invalid inventory counts');
  return Object.fromEntries(fields.map(k=>[k,v[k]]));
}
function meta(v){
  const c=counts(v,names);
  if(c.metadata-c.matched!==c.missing||c.matched-c.verified!==c.failed||c.pending>c.verified||c.usesKey>c.verified)throw new Error('Inconsistent inventory counts');
  return c;
}
export function initialInventoryProgress(){return {phase:'metadata',after:null,counts:Object.fromEntries(names.map(k=>[k,0])),filesystem:null};}
function validate(p){
  if(!p||!['metadata','filesystem','complete'].includes(p.phase)||!(p.after===null||uuid(p.after))||(p.phase!=='metadata'&&p.after!==null))throw new Error('Invalid inventory progress');
  const c=meta(p.counts);
  if(p.phase!=='complete'&&p.filesystem!==null)throw new Error('Invalid inventory progress');
  const fs=p.phase==='complete'?counts(p.filesystem,fsNames):null;
  if(fs&&fs.files<c.matched)throw new Error('Inconsistent filesystem inventory');
  return {phase:p.phase,after:p.after,counts:c,filesystem:fs};
}
function report(p){
  const result={phase:p.phase,counts:p.counts,retirementAuthorized:false};
  if(p.phase==='complete'){
    const orphan=p.filesystem.files-p.counts.matched;
    Object.assign(result,{filesystem:p.filesystem,orphan,clean:[orphan,p.filesystem.temporary,p.filesystem.unexpected,p.counts.missing,p.counts.pending,p.counts.failed].every(n=>n===0)});
  }
  return result;
}
export function createInventoryCampaign({store,inventory,authorize,canMaintain}={}){
  if(!['ensure','read','advance'].every(k=>typeof store?.[k]==='function')||!['metadataPage','filesystemSummary'].every(k=>typeof inventory?.[k]==='function')||![authorize,canMaintain].every(f=>typeof f==='function'))throw new TypeError('Invalid inventory campaign configuration');
  return async function step(input={}){
    const c=inventoryScope(input),limit=input.limit??50;
    if(!Number.isInteger(limit)||limit<1||limit>200)throw new TypeError('Invalid inventory limit');
    async function gate(){const scope={...c,actor:input.actor,action:'media_inventory_campaign'};if(await authorize(scope)!==true||await canMaintain(scope)!==true)throw new Error('Inventory campaign denied');}
    await gate();
    await store.ensure(c);
    const row=await store.read(c);
    if(!row||!nat(row.revision))throw new Error('Invalid checkpoint');
    const p=validate(row.progress);
    if(p.phase==='complete'){await gate();return {...report(p),advanced:false};}
    let next;
    if(p.phase==='metadata'){
      const page=await inventory.metadataPage({keyId:c.keyId,actor:input.actor,after:p.after,limit});
      const add=meta(page?.counts);
      if(add.metadata>limit||typeof page.done!=='boolean'||(page.done?page.nextAfter!==null:(!uuid(page.nextAfter)||(p.after!==null&&page.nextAfter<=p.after)||add.metadata!==limit)))throw new Error('Invalid inventory page result');
      next={phase:page.done?'filesystem':'metadata',after:page.nextAfter,counts:meta(Object.fromEntries(names.map(k=>[k,p.counts[k]+add[k]]))),filesystem:null};
    }else{
      const fs=await inventory.filesystemSummary({keyId:c.keyId,actor:input.actor});
      next={...p,phase:'complete',filesystem:counts(fs?.counts,fsNames)};
    }
    next=validate(next);
    await gate();
    if(row.revision===Number.MAX_SAFE_INTEGER)throw new Error('Inventory revision exhausted');
    if(await store.advance(c,row.revision,next)!==true)return {phase:'conflict',advanced:false,retirementAuthorized:false};
    return {...report(next),advanced:true};
  };
}
