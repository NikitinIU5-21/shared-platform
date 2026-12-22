import {randomUUID} from 'node:crypto';
const id=v=>{if(typeof v!=='string'||!v.length||v.length>128||/[^\x21-\x7e]/.test(v))throw Error('Invalid CRM identifier');return v};
const title=v=>{if(typeof v!=='string'||!v.trim()||v.trim().length>200)throw Error('Invalid CRM title');return v.trim()};
export function createPipelineService({applicationId,store,authorize}){
 const app=id(applicationId);
 for(const method of ['createPipeline','createDeal','moveDeal'])if(typeof store?.[method]!=='function')throw Error('CRM pipeline store required');
 if(typeof authorize!=='function')throw Error('CRM authorization required');
 async function scope(ctx,action,fields){
  const s=Object.freeze({applicationId:app,workspaceId:id(ctx.workspaceId),actorId:id(ctx.actorId),action,...fields});
  if(await authorize(s)!==true)throw Error('CRM pipeline denied');return s;
 }
 return Object.freeze({
  async createPipeline(ctx,input){
   if(!Array.isArray(input.stages)||input.stages.length<1||input.stages.length>100)throw Error('Invalid CRM stages');
   const stages=Object.freeze(input.stages.map((s,position)=>{
    if(!['open','won','lost'].includes(s.outcome))throw Error('Invalid CRM outcome');
    return Object.freeze({stageId:randomUUID(),title:title(s.title),position,outcome:s.outcome});
   }));
   if(!stages.some(s=>s.outcome==='open'))throw Error('CRM open stage required');
   return store.createPipeline(await scope(ctx,'pipeline.create',{pipelineId:randomUUID(),title:title(input.title),stages}));
  },
  async createDeal(ctx,contactId,pipelineId,stageId){
   return store.createDeal(await scope(ctx,'deal.create',{dealId:randomUUID(),contactId:id(contactId),pipelineId:id(pipelineId),stageId:id(stageId)}));
  },
  async moveDeal(ctx,dealId,stageId,expectedRevision){
   if(!Number.isSafeInteger(expectedRevision)||expectedRevision<1||expectedRevision>=Number.MAX_SAFE_INTEGER)throw Error('Invalid CRM deal revision');
   return store.moveDeal(await scope(ctx,'deal.move',{dealId:id(dealId),stageId:id(stageId),expectedRevision}));
  }
 });
}
// Trusted adapters must enforce active contact, pipeline and stage, same-pipeline
// transitions, revision CAS, and atomic audit. Initial deals require an open stage.
