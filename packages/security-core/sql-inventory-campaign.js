import {SQL_INVENTORY_SOURCES as sources} from './postgres-paged-sql-inventory.js';
const id=(v,max)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
const nat=v=>Number.isSafeInteger(v)&&v>=0;
const fields=['total','verified','matches','unknown'];
export function sqlInventoryScope(c){
  if(!id(c?.applicationId,256)||!id(c.keyId,128)||!id(c.fenceId,128)||typeof c.campaignId!=='string'||!/^[a-f0-9]{64}$/.test(c.campaignId))throw Error('Invalid SQL inventory campaign scope');
  return {applicationId:c.applicationId,campaignId:c.campaignId,keyId:c.keyId,fenceId:c.fenceId};
}
const zero=source=>({source,total:0,verified:0,matches:0,unknown:0});
function counts(c,source){
  if(!c||c.source!==source||!fields.every(k=>nat(c[k]))||c.total-c.verified!==c.unknown||c.matches>c.verified)throw Error('Invalid SQL inventory counts');
  return {source,...Object.fromEntries(fields.map(k=>[k,c[k]]))};
}
function cursorValid(c,source){
  const bot=/^(telegram|max)/.test(source),chunk=source==='streamChunks';
  return Array.isArray(c)&&c.length===(bot||chunk?2:1)&&id(c[0],256)&&(!(bot||chunk)||(chunk?nat(c[1])&&c[1]<=255:id(c[1],256)));
}
function later(a,b){
  for(let i=0;i<a.length;i++){if(a[i]!==b[i])return a[i]>b[i];}
  return false;
}
export function initialSqlInventoryProgress(){return {version:1,index:0,after:null,counts:sources.map(zero)};}
function validate(p){
  if(!p||p.version!==1||!nat(p.index)||p.index>sources.length||!Array.isArray(p.counts)||p.counts.length!==sources.length||!(p.after===null||p.index<sources.length&&cursorValid(p.after,sources[p.index])))throw Error('Invalid SQL inventory progress');
  const rows=sources.map((s,i)=>counts(p.counts[i],s));
  for(let i=p.index;i<rows.length;i++){
    if(i===p.index&&p.after!==null){if(rows[i].total===0)throw Error('Invalid SQL inventory progress');}
    else if(rows[i].total!==0)throw Error('Invalid SQL inventory progress');
  }
  return {version:1,index:p.index,after:p.after,counts:rows};
}
function report(p,advanced){
  const done=p.index===sources.length;
  return {coverage:'partial',phase:done?'complete':'scanning',source:done?null:sources[p.index],counts:p.counts,complete:done&&p.counts.every(c=>c.unknown===0),advanced,retirementAuthorized:false};
}
export function createSqlInventoryCampaign({store,page,authorize,canMaintain}={}){
  if(!['ensure','read','advance'].every(k=>typeof store?.[k]==='function')||![page,authorize,canMaintain].every(f=>typeof f==='function'))throw Error('Invalid SQL inventory campaign configuration');
  return async function step(input={}){
    const c=sqlInventoryScope(input),limit=input.limit??20;
    if(!Number.isInteger(limit)||limit<1||limit>100)throw Error('Invalid SQL inventory limit');
    async function gate(){const scope={...c,actor:input.actor,action:'sql_inventory_campaign'};if(await authorize({...scope})!==true||await canMaintain({...scope})!==true)throw Error('SQL inventory campaign denied');}
    await gate();await store.ensure(c);
    const row=await store.read(c);
    if(!row||!nat(row.revision))throw Error('Invalid SQL checkpoint');
    const p=validate(row.progress);
    if(p.index===sources.length){await gate();return report(p,false);}
    const source=sources[p.index],result=await page({...c,source,after:p.after,limit,actor:input.actor});
    const add=counts(result?.counts,source);
    if(result.coverage!=='partial'||result.retirementAuthorized!==false||typeof result.done!=='boolean'||add.total>limit||(result.done?(result.nextAfter!==null||add.total>=limit):(!cursorValid(result.nextAfter,source)||add.total!==limit||p.after!==null&&!later(result.nextAfter,p.after))))throw Error('Invalid SQL inventory page result');
    const nextCounts=p.counts.slice();nextCounts[p.index]=counts({source,...Object.fromEntries(fields.map(k=>[k,p.counts[p.index][k]+add[k]]))},source);
    const next=validate({version:1,index:p.index+(result.done?1:0),after:result.nextAfter,counts:nextCounts});
    await gate();if(row.revision===Number.MAX_SAFE_INTEGER)throw Error('SQL inventory revision exhausted');
    if(await store.advance(c,row.revision,next)!==true)return {phase:'conflict',advanced:false,retirementAuthorized:false};
    return report(next,true);
  };
}
