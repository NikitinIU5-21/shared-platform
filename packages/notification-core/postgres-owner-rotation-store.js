const id=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[^\x21-\x7e]/.test(v);
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function validate(c){
  if(!c||!id(c.applicationId)||!Array.isArray(c.mapping)||c.mapping.length>1000||!c.mapping.every(m=>hex(m?.source)&&hex(m?.target))||![c.expectedJobs,c.expectedPreferences].every(v=>Number.isSafeInteger(v)&&v>=0&&v<=5000)||c.expectedJobs+c.expectedPreferences>5000)throw new TypeError('Invalid owner rotation scope');
  const all=c.mapping.flatMap(m=>[m.source,m.target]);
  if(new Set(all).size!==all.length)throw new Error('Notification owner digest collision');
}
export function createPostgresNotificationOwnerRotationStore(pool){
  if(typeof pool?.connect!=='function')throw new TypeError('Expected PostgreSQL pool');
  return {async switchOwners(c){
    validate(c);const db=await pool.connect(),a=[c.applicationId];
    try{
      await db.query('BEGIN');
      if((await db.query('SELECT 1 FROM shared_notification_owner_rotations WHERE application_id=$1 FOR UPDATE',a)).rowCount)throw new Error('Use persistent notification owner migration');
      const jobs=(await db.query('SELECT job_id,owner_digest,status FROM shared_notification_jobs WHERE application_id=$1 ORDER BY job_id LIMIT 5001 FOR UPDATE',a)).rows;
      const prefs=(await db.query('SELECT owner_digest,preference_key FROM shared_notification_preferences WHERE application_id=$1 ORDER BY owner_digest,preference_key LIMIT 5001 FOR UPDATE',a)).rows;
      if(jobs.length!==c.expectedJobs||prefs.length!==c.expectedPreferences)throw new Error('Notification owner rotation count mismatch');
      if(jobs.some(j=>j.status==='processing'))throw new Error('Notification processing jobs remain');
      const map=new Map(c.mapping.map(m=>[m.source,m.target]));
      if([...jobs,...prefs].some(r=>r.owner_digest!==null&&!map.has(r.owner_digest)))throw new Error('Unknown notification owner');
      let movedJobs=0,movedPreferences=0;
      for(const [source,target] of map){
        movedJobs+=(await db.query('UPDATE shared_notification_jobs SET owner_digest=$3 WHERE application_id=$1 AND owner_digest=$2',[a[0],source,target])).rowCount;
        movedPreferences+=(await db.query('UPDATE shared_notification_preferences SET owner_digest=$3 WHERE application_id=$1 AND owner_digest=$2',[a[0],source,target])).rowCount;
      }
      if(movedJobs!==jobs.filter(j=>j.owner_digest!==null).length||movedPreferences!==prefs.length)throw new Error('Notification owner rotation write mismatch');
      const check=(await db.query('SELECT (SELECT count(*) FROM shared_notification_jobs WHERE application_id=$1) AS jobs,(SELECT count(*) FROM shared_notification_preferences WHERE application_id=$1) AS prefs',a)).rows[0];
      if(Number(check.jobs)!==jobs.length||Number(check.prefs)!==prefs.length)throw new Error('Notification owner rotation changed during cutover');
      await db.query('COMMIT');return {movedJobs,movedPreferences,ownerlessJobs:jobs.length-movedJobs};
    }catch(e){try{await db.query('ROLLBACK');}catch{}throw e;}finally{db.release();}
  }};
}
