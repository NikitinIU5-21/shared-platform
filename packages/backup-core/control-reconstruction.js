const HEX=/^[a-f0-9]{64}$/;
const check=(v,m='Invalid backup control reconstruction request')=>{if(!v)throw Error(m);};
const hex=v=>typeof v==='string'&&HEX.test(v);
const id=(v,max)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^!-~]/.test(v);

/**
 * Builds a deterministic, non-mutating reconstruction plan.
 * This module intentionally has no SQL client and cannot apply the plan.
 */
export function createBackupControlReconstructionPlanner({codec,authorize,verifyLineage}={}){
  check(typeof codec?.open==='function'&&typeof authorize==='function'&&typeof verifyLineage==='function','Invalid reconstruction planner configuration');
  return Object.freeze({
    async plan(input={}){
      check(id(input.applicationId,256)&&id(input.environment,128)&&hex(input.snapshotId)&&
        Number.isSafeInteger(input.generation)&&input.generation>=1&&hex(input.digest)&&
        Buffer.isBuffer(input.bytes)&&Number.isSafeInteger(input.currentSchemaVersion)&&input.currentSchemaVersion>=1,
        'Invalid reconstruction snapshot reference');
      const scope={applicationId:input.applicationId,environment:input.environment};
      if(await authorize({...scope,actor:input.actor,action:'backup_control_reconstruction_plan'})!==true)
        throw Error('Backup control reconstruction denied');
      const snapshot=codec.open({...scope,snapshotId:input.snapshotId,generation:input.generation,bytes:input.bytes,digest:input.digest});
      check(snapshot.schemaVersion<=input.currentSchemaVersion,'Snapshot schema is newer than the target database');
      check(await verifyLineage({...scope,snapshotId:snapshot.snapshotId,generation:snapshot.generation,previousDigest:snapshot.previousDigest,digest:input.digest})===true,
        'Backup control snapshot lineage is not verified');

      const auditBySubject=new Map();
      for(const event of snapshot.audit){
        if(!event.subjectId)continue;
        const events=auditBySubject.get(event.subjectId)??[];
        events.push(event);auditBySubject.set(event.subjectId,events);
      }
      for(const hold of snapshot.holds){
        const events=auditBySubject.get(hold.holdId)??[];
        const created=events.filter(event=>event.eventType==='hold-created');
        const released=events.filter(event=>event.eventType==='hold-released');
        check(created.length===1&&created[0].occurredAt<=hold.createdAt,
          'Preservation hold must have exactly one prior immutable creation audit');
        check(released.length<=1,'Preservation hold has duplicate immutable release audits');
        if(hold.active)check(released.length===0,'Active preservation hold conflicts with a release audit');
        else check(released.length===1&&released[0].occurredAt>=created[0].occurredAt,
          'Released preservation hold is missing a valid immutable release audit');
      }
      const restorableCatalog=snapshot.catalog.filter(row=>row.state==='recorded'&&row.pin&&row.result?.allVerified===true);
      const restorableIds=new Set(restorableCatalog.map(row=>row.backupId));
      const restorableHolds=snapshot.holds.filter(row=>restorableIds.has(row.backupId));
      const quarantinedHolds=snapshot.holds.filter(row=>!restorableIds.has(row.backupId)).map(row=>({holdId:row.holdId,backupId:row.backupId,reason:'held-backup-is-not-a-complete-recorded-catalog-entry'}));
      const quarantinedCatalog=snapshot.catalog.filter(row=>!restorableCatalog.includes(row)).map(row=>({
        backupId:row.backupId,state:row.state,reason:'catalog-entry-is-not-a-complete-recorded-backup'
      }));
      const restoredSchedule=snapshot.schedule===null?null:{
        revision:snapshot.schedule.revision,profileId:snapshot.schedule.profileId,
        enabled:false,intervalSeconds:snapshot.schedule.intervalSeconds,nextRunAt:null
      };
      return Object.freeze({
        status:'planned',executionSupported:false,requiresManualApproval:true,
        scope:Object.freeze(scope),
        source:Object.freeze({snapshotId:snapshot.snapshotId,generation:snapshot.generation,digest:input.digest,schemaVersion:snapshot.schemaVersion}),
        restore:Object.freeze({
          catalog:restorableCatalog,
          holds:restorableHolds,
          audit:snapshot.audit,
          schedule:restoredSchedule,
          drills:snapshot.drills.map(row=>({...row,restoreVerified:false,eligibility:'unknown'}))
        }),
        quarantine:Object.freeze({
          catalog:quarantinedCatalog,
          holds:quarantinedHolds,
          deliveryJobs:snapshot.deliveryJobs.map(row=>({backupId:row.backupId,reason:'delivery-is-never-resumed-automatically'})),
          passportJobs:snapshot.passportJobs.map(row=>({backupId:row.backupId,reason:'passport-delivery-is-never-resumed-automatically'})),
          retention:snapshot.retention.map(row=>({backupId:row.backupId,startedAt:row.startedAt,finishedAt:row.finishedAt,reason:'deletion-is-never-resumed-automatically'}))
        }),
        safety:Object.freeze({
          scheduleEnabled:false,deliveryEnabled:false,retentionEnabled:false,
          restoreEligibility:'unknown',freshRecoveryDrillRequired:true,
          immutableAuditPreserved:true,activeHoldsPreserved:true
        }),
        counts:Object.freeze({
          catalog:restorableCatalog.length,quarantinedCatalog:quarantinedCatalog.length,
          holds:restorableHolds.length,activeHolds:restorableHolds.filter(row=>row.active).length,quarantinedHolds:quarantinedHolds.length,
          audit:snapshot.audit.length,drills:snapshot.drills.length,
          quarantinedDeliveryJobs:snapshot.deliveryJobs.length,
          quarantinedPassportJobs:snapshot.passportJobs.length,
          quarantinedRetention:snapshot.retention.length
        })
      });
    }
  });
}
