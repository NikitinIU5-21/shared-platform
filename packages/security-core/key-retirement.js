// Advisory preflight only: never disables, deletes or exports key material.
const id=(v,max)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
const checks=Object.freeze(['inventoryComplete','inactiveInAllRuntimes','liveReferencesAbsent','rotationAndReplayComplete','backupsRecoverableWithoutKey','maintenanceFenceActive']);
export function createKeyRetirementPreflight({authorize,inspect}={}){
  if(typeof authorize!=='function'||typeof inspect!=='function')throw new TypeError('Invalid retirement preflight configuration');
  return async function assess({applicationId,environment,purpose,keyId,actor}={}){
    if(!id(applicationId,256)||!id(environment,128)||!id(purpose,128)||!id(keyId,128))throw new TypeError('Invalid retirement scope');
    const scope=Object.freeze({applicationId,environment,purpose,keyId});
    if(await authorize(scope,actor)!==true)throw new Error('Retirement assessment denied');
    let evidence;
    try{evidence=await inspect(scope);}catch{return {ready:false,blockers:['evidenceUnavailable']};}
    const blockers=checks.filter(check=>!evidence||!Object.hasOwn(evidence,check)||evidence[check]!==true);
    return {ready:blockers.length===0,blockers};
  };
}
