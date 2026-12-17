import {createHash,randomBytes} from 'node:crypto';
const id=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[^\x21-\x7e]/.test(v);
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const slug=v=>typeof v==='string'&&/^[a-z0-9][a-z0-9_.-]{0,63}$/.test(v);
export function createDeletionOrchestrator({applicationId,store,authorize,canRun,canFinalize,planVersion,steps,leaseSeconds=300}){
  if(!id(applicationId)||!store||!['claim','settle','status'].every(k=>typeof store[k]==='function')||![authorize,canRun,canFinalize].every(f=>typeof f==='function')||!slug(planVersion)||!Array.isArray(steps)||steps.length<1||steps.length>32||!Number.isInteger(leaseSeconds)||leaseSeconds<30||leaseSeconds>900)throw new TypeError('Invalid deletion orchestrator configuration');
  const plan=steps.map(s=>({name:s?.name,run:s?.run,verify:s?.verify}));
  if(plan.some(s=>!slug(s.name)||typeof s.run!=='function'||typeof s.verify!=='function')||new Set(plan.map(s=>s.name)).size!==plan.length)throw new TypeError('Invalid deletion steps');
  const planHash=createHash('sha256').update(JSON.stringify([planVersion,...plan.map(s=>s.name)])).digest('hex');
  async function scope(input,action){
    if(!id(input?.subjectId)||!hex(input.requestId)||(input.applicationId!==undefined&&input.applicationId!==applicationId))throw new TypeError('Invalid deletion orchestration scope');
    const c={applicationId,subjectId:input.subjectId,requestId:input.requestId,planHash,stepCount:plan.length};
    if(await authorize({...c,action,context:input.context})!==true)throw new Error('Deletion orchestration forbidden');return c;
  }
  function report(r){
    if(!r)return {status:'not_started',completed:0,total:plan.length,next:plan[0].name};
    if(!Number.isInteger(r.stepIndex)||r.stepIndex<0||r.stepIndex>plan.length)throw new Error('Invalid deletion progress');
    return {status:r.status,completed:r.stepIndex,total:plan.length,next:plan[r.stepIndex]?.name??null};
  }
  return {
    async status(input){return report(await store.status(await scope(input,'orchestration_status')));},
    async runNext(input){
      const c=await scope(input,'orchestration_run'),context=input.context;
      if(await canRun({...c,context})!==true)return {status:'held'};
      const token=randomBytes(32).toString('hex'),r=await store.claim({...c,token,leaseSeconds});
      if(r.status!=='claimed')return report(r);
      const step=plan[r.stepIndex];if(!step)throw new Error('Invalid claimed deletion step');
      const execution={...c,context,step:step.name,leaseToken:token,attempt:r.attempts,idempotencyKey:createHash('sha256').update(JSON.stringify([applicationId,c.subjectId,c.requestId,planHash,step.name])).digest('hex')};
      let done=false,failed=false;
      try{if(await canRun({...c,context})===true)done=await step.run(execution)===true;}catch{failed=true;}
      const saved=await store.settle({...c,token,stepIndex:r.stepIndex,done,delaySeconds:done?0:failed?30:5});
      return saved?{...report(saved),status:done?(saved.stepIndex===plan.length?'complete':'advanced'):failed?'retry':'pending'}:{status:'lease_lost'};
    },
    async canErase(input){
      const c=await scope(input,'orchestration_finalize'),context=input.context;
      if(await canFinalize({...c,context})!==true)return false;
      const r=await store.status(c);if(!r||r.status!=='complete'||r.stepIndex!==plan.length)return false;
      for(const step of plan)if(await step.verify({...c,context,step:step.name})!==true)return false;
      return await canFinalize({...c,context})===true;
    }
  };
}
