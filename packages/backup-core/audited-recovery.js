// Explicit attempt identity is required; this wrapper does not replay operations.
export function createAuditedBackupRecovery({restore,record}={}){
 if(typeof restore!=='function'||typeof record!=='function')throw Error('Invalid audited recovery configuration');
 return async function run(input={}){
  const {applicationId,environment,backupId,attemptId,actor,actorRef}=input;
  const scope={applicationId,environment,backupId,attemptId,actor,actorRef};
  const started=await record({...scope,outcome:'started'});
  if(started?.status!=='recorded')throw Error('Recovery attempt already started; reconcile before retry');
  let result;
  try{
   result=await restore(input);
  }catch(error){
   try{await record({...scope,outcome:'failed'});}catch(auditError){throw new AggregateError([error,auditError],'Recovery failed and audit unavailable');}
   throw error;
  }
  if(result?.status!=='staged'||result.restoreVerified!==false)throw Error('Unexpected recovery result; reconcile attempt');
  try{await record({...scope,outcome:'staged'});}
  catch(error){throw new Error('Recovery staged but audit unavailable; reconcile attempt',{cause:error});}
  return result;
 };
}
