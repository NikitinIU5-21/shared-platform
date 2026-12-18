const id=(v,max)=>typeof v==='string' && v.length>=1 && v.length<=max && !/[^\x21-\x7e]/.test(v);

// Same session lock as the PostgreSQL retention worker. No catalog dependency for
// staging bytes, but a surviving retirement ledger is required in this mode.
export function createPostgresBackupRecoveryGuard({pool,authorize}={}) {
  if(typeof pool?.connect!=='function'||typeof authorize!=='function')throw Error('Invalid recovery guard');
  return async function withRecoveryGuard(v,fn){
    const {applicationId,environment,backupId,actor}=v;
    if(!id(applicationId,256)||!id(environment,128)||typeof backupId!=='string'||!/^[a-f0-9]{64}$/.test(backupId)||typeof fn!=='function')
      throw Error('Invalid recovery guard scope');
    const c={applicationId,environment,backupId,actor};
    const args=[applicationId,environment,backupId];
    const gate=async()=>{if(await authorize({...c,action:'backup_recovery_guard'})!==true)throw Error('Backup recovery guard denied');};
    await gate();
    const db=await pool.connect();
    const lock=[JSON.stringify(['backup-retention',applicationId,environment])];
    let acquired=false, discard=true, active=true;
    try{
      acquired=(await db.query('SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS ok',lock)).rows[0].ok===true;
      if(!acquired)throw Error('Backup recovery busy');
      const assertActive=async()=>{
        if(!active)throw Error('Backup recovery guard closed');
        await gate();
        const found=await db.query('SELECT 1 FROM shared_backup_retention WHERE application_id=$1 AND environment=$2 AND backup_id=$3',args);
        if(found.rowCount!==0)throw Error('Backup is retiring or retired');
      };
      await assertActive();
      const result=await fn(assertActive);
      await assertActive();
      return result;
    }finally{
      active=false;
      try{
        if(acquired && (await db.query('SELECT pg_advisory_unlock(hashtextextended($1,0)) AS ok',lock)).rows[0].ok!==true)
          throw Error('Backup recovery lock lost');
        discard=false;
      }finally{db.release(discard);}
    }
  };
}
