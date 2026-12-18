const id=(v,max)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const check=ok=>{if(!ok)throw Error('Invalid backup recovery retention gate configuration');};

/**
 * Adapts signed recovery certificates to the PostgreSQL retention callbacks.
 * The caller must still supply withPostgresPreservationGuard as preservationGuard:
 * the hold check and catalog row lock are transactionally enforced at deletion time.
 */
export function createBackupRecoveryRetentionGate({certificates,loadCertificate,resolveRelease,authorize,canExpire}={}){
  check(typeof certificates?.isCurrent==='function'&&typeof loadCertificate==='function'
    &&typeof resolveRelease==='function'&&typeof authorize==='function'&&typeof canExpire==='function');
  async function allowed(input,action){
    return await authorize({...input,action})===true;
  }
  async function restoreVerified(input={}){
    const scope={applicationId:input.applicationId,environment:input.environment,backupId:input.backupId,manifestId:input.manifestId,actor:input.actor};
    if(!id(scope.applicationId,256)||!id(scope.environment,128)||!hex(scope.backupId)||!hex(scope.manifestId))return false;
    try{
      if(!await allowed(scope,'backup_recovery_certificate_retention_check'))return false;
      const release=await resolveRelease(scope);
      if(!id(release?.releaseId,160)||!hex(release?.releaseDigest))return false;
      const certificate=await loadCertificate(scope);
      if(!certificate)return false;
      const current=await certificates.isCurrent(certificate,{...scope,releaseId:release.releaseId,releaseDigest:release.releaseDigest});
      if(current!==true)return false;
      return await allowed(scope,'backup_recovery_certificate_retention_check');
    }catch{return false;}
  }
  async function mayExpire(input={}){
    const scope={applicationId:input.applicationId,environment:input.environment,backupId:input.backupId,manifestId:input.manifestId,actor:input.actor};
    if(!id(scope.applicationId,256)||!id(scope.environment,128)||!hex(scope.backupId)||!hex(scope.manifestId))return false;
    try{
      if(!await allowed(scope,'backup_retention_eligibility_check'))return false;
      if(await canExpire(scope)!==true)return false;
      return await allowed(scope,'backup_retention_eligibility_check');
    }catch{return false;}
  }
  return Object.freeze({restoreVerified,canExpire:mayExpire});
}
