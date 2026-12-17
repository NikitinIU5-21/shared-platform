// Registry metadata only. Never creates, exposes, disables or destroys secret material.
const id=(v,max)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
const states=['staged','active','decrypt_only','retirement_pending','retired'];
export function lifecycleScope(c){
  if(!id(c?.applicationId,256)||!id(c.environment,128)||!id(c.purpose,128))throw new TypeError('Invalid lifecycle scope');
  return {applicationId:c.applicationId,environment:c.environment,purpose:c.purpose};
}
function validate(rows){
  if(!Array.isArray(rows)||rows.length>128)throw new Error('Invalid key registry');
  const seen=new Set();let active=0;
  return rows.map(r=>{
    if(!id(r?.keyId,128)||seen.has(r.keyId)||!states.includes(r.state))throw new Error('Invalid key registry');
    seen.add(r.keyId);if(r.state==='active'&&++active>1)throw new Error('Multiple active keys');
    return {keyId:r.keyId,state:r.state};
  });
}
export function createKeyLifecycle({store,authorize,canMaintain,assess}={}){
  if(!['ensure','read','advance'].every(k=>typeof store?.[k]==='function')||![authorize,canMaintain,assess].every(f=>typeof f==='function'))throw new TypeError('Invalid lifecycle configuration');
  return async function transition(input={}){
    const c=lifecycleScope(input),{keyId,action,actor,fenceId}=input;
    if(!id(keyId,128)||!id(fenceId,128)||!['stage','activate','request_retirement','cancel_retirement','finalize_retirement'].includes(action))throw new TypeError('Invalid lifecycle transition');
    const scope={...c,keyId,action,actor,fenceId};
    async function gate(){if(await authorize({...scope})!==true||await canMaintain({...scope})!==true)throw new Error('Key lifecycle denied');}
    await gate();await store.ensure(c);
    const row=await store.read(c);
    if(!row||!Number.isSafeInteger(row.revision)||row.revision<0||row.revision===Number.MAX_SAFE_INTEGER)throw new Error('Invalid registry revision');
    const rows=validate(row.registry),target=rows.find(r=>r.keyId===keyId);
    if(action==='stage'){
      if(target||rows.length===128)throw new Error('Key ID already registered or registry full');
      rows.push({keyId,state:'staged'});
    }else if(action==='activate'){
      if(target?.state!=='staged')throw new Error('Invalid lifecycle transition');
      for(const r of rows)if(r.state==='active')r.state='decrypt_only';
      target.state='active';
    }else if(action==='request_retirement'||action==='finalize_retirement'){
      const finalizing=action==='finalize_retirement';
      if(target?.state!==(finalizing?'retirement_pending':'decrypt_only'))throw new Error('Invalid lifecycle transition');
      if(finalizing&&(!Number.isSafeInteger(input.expectedRevision)||input.expectedRevision!==row.revision))throw new Error('Stale retirement revision');
      const evidence=await assess({...c,keyId,actor,fenceId,revision:row.revision,action});
      if(evidence?.ready!==true||!Array.isArray(evidence.blockers)||evidence.blockers.length!==0)return {status:'blocked',changed:false,retirementAuthorized:false};
      target.state=finalizing?'retired':'retirement_pending';
    }else{
      if(target?.state!=='retirement_pending')throw new Error('Invalid lifecycle transition');
      target.state='decrypt_only';
    }
    await gate();
    if(await store.advance(c,row.revision,validate(rows))!==true)return {status:'conflict',changed:false,retirementAuthorized:false};
    return {status:'recorded',changed:true,revision:row.revision+1,registry:rows,retirementAuthorized:false};
  };
}
