import {createHash} from 'node:crypto';

export const BACKUP_CONTROL_RECOVERY_EXECUTOR_CONTRACT_VERSION=1;
const HEX=/^[a-f0-9]{64}$/;
const check=(value,message='Invalid backup control recovery execution request')=>{if(!value)throw Error(message);};
const id=(value,max)=>typeof value==='string'&&value.length>=1&&value.length<=max&&!/[^!-~]/.test(value);
const hex=value=>typeof value==='string'&&HEX.test(value);
function canonical(value){
  if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
  if(value&&typeof value==='object'){
    return '{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+canonical(value[key])).join(',')+'}';
  }
  return JSON.stringify(value);
}
const digest=value=>createHash('sha256').update(canonical(value)).digest('hex');
function validatePlan(plan){
  check(plan&&typeof plan==='object'&&plan.status==='planned'&&plan.executionSupported===false&&plan.requiresManualApproval===true);
  check(id(plan.scope?.applicationId,256)&&id(plan.scope?.environment,128));
  check(hex(plan.source?.snapshotId)&&hex(plan.source?.digest)&&Number.isSafeInteger(plan.source?.generation)&&plan.source.generation>=1);
  check(Array.isArray(plan.restore?.catalog)&&Array.isArray(plan.restore?.holds)&&Array.isArray(plan.restore?.audit));
  check(plan.restore.schedule===null||plan.restore.schedule&&plan.restore.schedule.enabled===false&&plan.restore.schedule.nextRunAt===null);
  check(plan.safety?.scheduleEnabled===false&&plan.safety?.deliveryEnabled===false&&plan.safety?.retentionEnabled===false);
  check(plan.safety?.freshRecoveryDrillRequired===true&&plan.safety?.immutableAuditPreserved===true&&plan.safety?.activeHoldsPreserved===true);
  check(plan.quarantine&&Array.isArray(plan.quarantine.deliveryJobs)&&Array.isArray(plan.quarantine.passportJobs)&&Array.isArray(plan.quarantine.retention));
}
function validateApproval(approval,{planDigest,sourceDigest,targetEnvironment,now}){
  check(hex(approval?.approvalId)&&hex(approval?.operatorRef)&&hex(approval?.planDigest)&&hex(approval?.sourceDigest));
  check(approval.planDigest===planDigest&&approval.sourceDigest===sourceDigest,'Recovery approval digest does not match the plan and source snapshot');
  check(approval.targetEnvironment===targetEnvironment&&id(approval.targetEnvironment,128),'Recovery approval target environment mismatch');
  check(Number.isSafeInteger(approval.approvedAt)&&Number.isSafeInteger(approval.expiresAt),'Invalid recovery approval validity window');
  check(approval.approvedAt<=now&&approval.expiresAt>now&&approval.expiresAt>approval.approvedAt,'Recovery approval is expired or not yet valid');
}
function deepFreeze(value){
  if(value&&typeof value==='object'&&!Object.isFrozen(value)){
    for(const child of Object.values(value))deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}
function operationsFor(plan){
  const operations=[];
  operations.push({kind:'verify-source-lineage',snapshotId:plan.source.snapshotId,generation:plan.source.generation,digest:plan.source.digest});
  for(const row of plan.restore.catalog){
    operations.push({kind:'verify-manifest-and-key-reference',backupId:row.backupId,manifestId:row.manifestId});
    operations.push({kind:'insert-catalog-if-absent-or-compare-exactly',backupId:row.backupId});
  }
  for(const event of plan.restore.audit)operations.push({kind:'insert-immutable-audit-if-absent-or-compare-exactly',eventId:event.eventId});
  for(const hold of plan.restore.holds)operations.push({kind:'insert-hold-if-absent-or-preserve-stronger-existing',holdId:hold.holdId,backupId:hold.backupId});
  operations.push({kind:'disable-target-schedule-and-clear-leases'});
  operations.push({kind:'verify-restored-row-counts-and-digests'});
  operations.push({kind:'write-idempotency-receipt'});
  return operations;
}

/**
 * Creates an approval-bound execution manifest only.
 * It deliberately has no PostgreSQL client and cannot apply writes.
 * A later adapter must implement the documented transaction contract.
 */
export function createBackupControlRecoveryExecutionContract({authorize,verifyApproval}={}){
  check(typeof authorize==='function'&&typeof verifyApproval==='function','Invalid recovery execution contract configuration');
  return Object.freeze({
    async prepare({plan,approval,actor,target,now=Date.now()}={}){
      validatePlan(plan);
      check(Number.isSafeInteger(now)&&now>0);
      check(id(target?.applicationId,256)&&target.applicationId===plan.scope.applicationId);
      check(id(target?.environment,128)&&target.environment!==plan.scope.environment,'Recovery target must be isolated from the source environment');
      check(!['prod','production','live'].includes(target.environment.toLowerCase())&&target.production!==true,'Production recovery targets are forbidden by this contract');
      check(id(target?.databaseRef,256)&&target?.isolation==='isolated','Recovery target must be an explicitly isolated database');
      const planDigest=digest(plan);
      const binding={planDigest,sourceDigest:plan.source.digest,targetEnvironment:target.environment,now};
      validateApproval(approval,binding);
      if(await authorize({applicationId:plan.scope.applicationId,environment:target.environment,actor,action:'backup_control_recovery_prepare'})!==true)
        throw Error('Backup control recovery authorization denied');
      if(await verifyApproval({approval,planDigest,sourceDigest:plan.source.digest,target,actor,now})!==true)
        throw Error('Backup control recovery approval signature is invalid');
      const operations=operationsFor(plan);
      const payload={
        contractVersion:BACKUP_CONTROL_RECOVERY_EXECUTOR_CONTRACT_VERSION,
        status:'prepared',
        executionSupported:false,
        requiresSeparateExecutorImplementation:true,
        source:{...plan.source,applicationId:plan.scope.applicationId,environment:plan.scope.environment},
        target:{applicationId:target.applicationId,environment:target.environment,databaseRef:target.databaseRef,isolation:'isolated'},
        approval:{approvalId:approval.approvalId,operatorRef:approval.operatorRef,approvedAt:approval.approvedAt,expiresAt:approval.expiresAt},
        planDigest,
        operations,
        quarantine:{
          deliveryJobs:plan.quarantine.deliveryJobs.length,
          passportJobs:plan.quarantine.passportJobs.length,
          retention:plan.quarantine.retention.length
        },
        safety:{
          writesOnlyToIsolatedTarget:true,
          sourceDatabaseReadOnly:true,
          scheduleEnabled:false,
          deliveryEnabled:false,
          retentionEnabled:false,
          destructiveOperationsAllowed:false,
          workersMayStart:false,
          freshRecoveryDrillRequired:true,
          productionPromotionAllowed:false
        }
      };
      return deepFreeze({...payload,manifestDigest:digest(payload)});
    }
  });
}

/** Re-checks the immutable safety envelope immediately before adapter execution. */
export function assertBackupControlRecoveryExecutionRequest(request){
  check(request&&request.contractVersion===BACKUP_CONTROL_RECOVERY_EXECUTOR_CONTRACT_VERSION&&request.status==='prepared');
  check(request.executionSupported===false&&request.requiresSeparateExecutorImplementation===true);
  const allowedKeys=['contractVersion','status','executionSupported','requiresSeparateExecutorImplementation','source','target','approval','planDigest','operations','quarantine','safety','manifestDigest'];
  check(Object.keys(request).every(key=>allowedKeys.includes(key))&&allowedKeys.every(key=>Object.hasOwn(request,key)));
  const {manifestDigest,...payload}=request;
  check(hex(manifestDigest)&&digest(payload)===manifestDigest,'Recovery execution manifest was modified after approval');
  check(request.source?.applicationId===request.target?.applicationId&&request.source.environment!==request.target.environment);
  check(request.target?.isolation==='isolated'&&id(request.target.databaseRef,256));
  check(hex(request.planDigest)&&hex(request.source?.digest)&&hex(request.source?.snapshotId));
  check(request.safety?.writesOnlyToIsolatedTarget===true&&request.safety?.sourceDatabaseReadOnly===true);
  check(request.safety?.scheduleEnabled===false&&request.safety?.deliveryEnabled===false&&request.safety?.retentionEnabled===false);
  check(request.safety?.destructiveOperationsAllowed===false&&request.safety?.workersMayStart===false);
  check(request.safety?.freshRecoveryDrillRequired===true&&request.safety?.productionPromotionAllowed===false);
  check(Array.isArray(request.operations)&&request.operations.length>=3);
  check(request.operations.every(operation=>!['resume-delivery','resume-passport','resume-retention','delete-source-object','promote-production'].includes(operation.kind)));
  return true;
}
