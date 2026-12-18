const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=(v,max)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
const check=v=>{if(!v)throw Error('Invalid retirement replication state');};
// Host must hold a continuous external maintenance fence across ALL pages,
// starting at null. A page is not proof of overall historical coverage.
export function createPostgresRetirementReplication({pool,witness,authorize,assertMaintenance}={}){
  check(typeof pool?.connect==='function'&&typeof witness?.record==='function'&&typeof authorize==='function'&&typeof assertMaintenance==='function');
  return async function replicate({applicationId,environment,actor,after=null,limit=25}={}){
    check(id(applicationId,256)&&id(environment,128)&&(after===null||hex(after))&&Number.isInteger(limit)&&limit>=1&&limit<=100);
    const scope={applicationId,environment,actor};
    async function gate(extra={}){
      if(await authorize({...scope,...extra,action:'backup_retirement_replicate'})!==true)throw Error('Retirement replication denied');
      if(await assertMaintenance(scope)!==true)throw Error('Retirement replication maintenance fence lost');
    }
    await gate();
    const db=await pool.connect(),lock=[JSON.stringify(['backup-retention',applicationId,environment])];
    let acquired=false,discard=true;
    try{
      acquired=(await db.query('SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS ok',lock)).rows[0].ok===true;
      if(!acquired)throw Error('Retirement replication busy');
      const {rows}=await db.query('SELECT backup_id,manifest_id FROM shared_backup_retention WHERE application_id=$1 AND environment=$2 AND ($3::varchar IS NULL OR backup_id>$3) ORDER BY backup_id LIMIT $4',[applicationId,environment,after,limit+1]);
      check(rows.length<=limit+1);
      const page=rows.slice(0,limit);let previous=after;
      for(const row of page){
        check(hex(row.backup_id)&&hex(row.manifest_id)&&(previous===null||row.backup_id>previous));
        const input={...scope,backupId:row.backup_id,manifestId:row.manifest_id};
        await gate(input);
        if((await witness.record(input))?.allVerified!==true)throw Error('Retirement replication incomplete');
        await gate(input);
        previous=row.backup_id;
      }
      await gate();
      return {replicated:page.length,nextAfter:rows.length>limit?previous:null,coverage:'page-only'};
    }finally{
      try{
        if(acquired)check((await db.query('SELECT pg_advisory_unlock(hashtextextended($1,0)) AS ok',lock)).rows[0].ok===true);
        discard=false;
      }finally{db.release(discard);}
    }
  };
}
