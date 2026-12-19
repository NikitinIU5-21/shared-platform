import {createPostgresBackupCatalog} from './postgres-catalog.js';

const id=(v,max)=>typeof v==='string' && v.length>0 && v.length<=max && !/[^\x21-\x7e]/.test(v);
const valid=(v,max)=>Number.isInteger(v) && v>=1 && v<=max;
const check=ok=>{if(!ok) throw Error('Invalid retention state or policy');};

// Only completed queued backups participate. Preserve the catalog as immutable history.
const inventory = `SELECT c.backup_id, j.manifest_id, r.started_at, r.manifest_id AS prior_manifest,
  r.targets AS prior_targets, c.updated_at < clock_timestamp()-($3::int * interval '24 hours') AS expired
FROM shared_backup_catalog c
JOIN shared_backup_delivery_jobs j USING(application_id,environment,backup_id)
LEFT JOIN shared_backup_retention r USING(application_id,environment,backup_id)
WHERE c.application_id=$1 AND c.environment=$2 AND c.state='recorded'
  AND j.state='completed' AND r.finished_at IS NULL
ORDER BY c.created_at DESC,c.backup_id DESC LIMIT 1001`;

export function createPostgresBackupRetention({pool,manifestCodec,authorize,canExpire,restoreVerified,stores,retirementWitness,preservationGuard,recordAudit}={}) {
  check(typeof pool?.connect==='function' && typeof manifestCodec?.open==='function');
  check([authorize,canExpire,restoreVerified].every(f=>typeof f==='function'));
  check(retirementWitness===undefined||typeof retirementWitness?.record==='function');
  check(typeof preservationGuard==='function','A transactional preservation guard is required for retention');
  check(recordAudit===undefined||typeof recordAudit==='function');
  const adapters=new Map(Object.entries(stores??{}));
  return async function tick({applicationId,environment,actor,keepLast,keepDays,apply=false,attemptId,actorRef}={}) {
    check(id(applicationId,256) && id(environment,128) && valid(keepLast,999) && valid(keepDays,36500) && typeof apply==='boolean');
    const base={applicationId,environment,actor};
    const gate=async extra=>{
      if(await authorize({...base,...extra,action:apply?'backup_retention_apply':'backup_retention_preview'})!==true)
        throw Error('Backup retention denied');
    };
    await gate({});
    const db=await pool.connect();
    const args=[applicationId,environment];
    const lock=[JSON.stringify(['backup-retention',...args])];
    let acquired=false;
    try {
      acquired=(await db.query('SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS ok',lock)).rows[0].ok;
      if(!acquired) return {status:'busy'};
      const catalog=createPostgresBackupCatalog({pool:db,manifestCodec,authorize});
      const {rows}=await db.query(inventory,[...args,keepDays]);
      check(rows.length<=1000);
      const groups=new Map();
      let candidate;
      for(const row of rows) {
        const scope={...base,backupId:row.backup_id};
        const saved=await catalog.read(scope);
        check(saved?.state==='recorded' && saved.result.allVerified && saved.pin.reference.objectId===row.manifest_id);
        const manifest=manifestCodec.open({...scope,bytes:saved.pin.bytes,reference:saved.pin.reference});
        const targets=[...saved.targets].sort();
        const key=JSON.stringify([targets,manifest.streams.map(s=>s.kind+'/'+s.streamId).sort()]);
        const newer=groups.get(key)??[];
        const info={...scope,manifestId:row.manifest_id};
        if(row.started_at) {
          check(row.prior_manifest===row.manifest_id && row.prior_targets===JSON.stringify(targets));
          // A partial deletion can never protect another backup or count toward the floor.
          if(!row.expired || newer.length<keepLast) return {status:'paused',backupId:scope.backupId};
        } else {
          if(newer.length<keepLast) {
            newer.push(info);
            groups.set(key,newer);
            continue;
          }
          if(!row.expired) continue;
        }
        await gate(info);
        const witness=newer[0];
        const allowed=async()=>await restoreVerified({...witness})===true && await canExpire({...info})===true;
        if(!await allowed()) {
          if(row.started_at) return {status:'paused',backupId:scope.backupId};
          continue;
        }
        candidate={info,targets,manifest,reference:saved.pin.reference,allowed,resume:!!row.started_at};
        if(row.started_at) break;
      }
      if(!candidate) return {status:'idle'};
      const {info,targets,manifest,reference,allowed,resume}=candidate;
      const summary={backupId:info.backupId,manifestId:info.manifestId,targets:[...targets],resume,
        objectsPerTarget:manifest.chunkCount+1};
      await gate(info);
      if(!apply) return {...summary,status:'preview'};
      const auditScope={...base,backupId:info.backupId,attemptId,actorRef};
      if(recordAudit){
        check(typeof attemptId==='string'&&/^[a-f0-9]{64}$/.test(attemptId));
        const start=await recordAudit({...auditScope,outcome:'started'});
        if(start?.status!=='recorded')throw Error('Retention attempt already started; reconcile before retry');
      }
      let result;
      try{
      result=await preservationGuard(db,info,async()=>{
        for(const target of targets) {
          check(typeof adapters.get(target)?.removeVerified==='function');
          await gate({...info,target});
        }
        if(!await allowed()) return {paused:true};
        const params=[...args,info.backupId];
        if(!resume) await db.query('INSERT INTO shared_backup_retention(application_id,environment,backup_id,manifest_id,targets) VALUES($1,$2,$3,$4,$5)',
          [...params,info.manifestId,JSON.stringify(targets)]);
        return {params,objects:[reference,...manifest.streams.flatMap(s=>s.chunks)]};
      },async prepared=>{
        if(prepared.paused)return {...summary,status:'paused'};
        const {params,objects}=prepared;
        // A retirement witness must be durable before physical deletion; the retention intent
        // is already committed, so a crash resumes instead of forgetting partial deletion.
        if(retirementWitness && (await retirementWitness.record({...info}))?.allVerified!==true)
          return {...summary,status:'paused'};
        for(const target of targets) {
          for(const {objectId,size} of objects) {
            await gate({...info,target});
            if(!await allowed()) return {...summary,status:'paused'};
            const result=await adapters.get(target).removeVerified({applicationId,environment,backupId:info.backupId,objectId,size});
            check(result==='removed'||result==='absent');
          }
        }
        await gate(info);
        if(!await allowed()) return {...summary,status:'paused'};
        const done=await db.query(`WITH finished AS (
          UPDATE shared_backup_retention SET finished_at=clock_timestamp()
          WHERE application_id=$1 AND environment=$2 AND backup_id=$3 AND manifest_id=$4 AND finished_at IS NULL
          RETURNING application_id,environment,backup_id
        ), cleaned AS (
          DELETE FROM shared_backup_retry_spool s USING finished f
          WHERE s.application_id=f.application_id AND s.environment=f.environment AND s.backup_id=f.backup_id AND s.state='verified'
        ) SELECT backup_id FROM finished`,[...params,info.manifestId]);
        check(done.rowCount===1);
        return {...summary,status:'expired'};
      });
      }catch(error){
        if(recordAudit){try{await recordAudit({...auditScope,outcome:'failed'});}catch(auditError){throw new AggregateError([error,auditError],'Retention failed and audit unavailable');}}
        throw error;
      }
      if(recordAudit){try{await recordAudit({...auditScope,outcome:result.status==='expired'?'completed':'blocked'});}catch(error){throw new Error('Retention outcome audit unavailable; reconcile attempt',{cause:error});}}
      return result;
    } finally {
      // Destroy the session on unlock failure to avoid leaking a session-scoped lock.
      let discard=true;
      try {
        if(acquired) check((await db.query('SELECT pg_advisory_unlock(hashtextextended($1,0)) AS ok',lock)).rows[0].ok);
        discard=false;
      } finally {db.release(discard);}
    }
  };
}
