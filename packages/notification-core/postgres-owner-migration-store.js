const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[^\x21-\x7e]/.test(v);
const campaign='shared_notification_owner_rotations',mapping='shared_notification_owner_rotation_map',jobs='shared_notification_jobs',prefs='shared_notification_preferences';
function validate(c){if(!c||!id(c.applicationId)||!hex(c.sourceTag)||!hex(c.targetTag)||c.sourceTag===c.targetTag)throw new TypeError('Invalid owner migration scope');}
function number(v){const n=Number(v);if(!Number.isSafeInteger(n)||n<0)throw new Error('Invalid owner migration count');return n;}
function view(m){return {state:m.state,jobs:number(m.jobs),ownedJobs:number(m.owned_jobs),preferences:number(m.prefs),movedJobs:number(m.moved_jobs),movedPreferences:number(m.moved_prefs)};}
export function createPostgresNotificationOwnerMigrationStore(pool){
  if(typeof pool?.connect!=='function')throw new TypeError('Expected PostgreSQL pool');
  async function tx(c,fn,begin=false){
    validate(c);const db=await pool.connect();try{
      await db.query('BEGIN');
      const m=(await db.query(`SELECT * FROM ${campaign} WHERE application_id=$1 FOR UPDATE`,[c.applicationId])).rows[0];
      if(!begin&&(!m||m.source_tag!==c.sourceTag||m.target_tag!==c.targetTag))throw new Error('Notification owner campaign mismatch');
      const out=await fn(db,c.applicationId,m);await db.query('COMMIT');return out;
    }catch(e){try{await db.query('ROLLBACK');}catch{}throw e;}finally{db.release();}
  }
  async function counts(db,app){
    const r=(await db.query(`SELECT (SELECT count(*) FROM ${jobs} WHERE application_id=$1) AS jobs,(SELECT count(*) FROM ${jobs} WHERE application_id=$1 AND owner_digest IS NOT NULL) AS owned_jobs,(SELECT count(*) FROM ${jobs} WHERE application_id=$1 AND status='processing') AS processing,(SELECT count(*) FROM ${prefs} WHERE application_id=$1) AS prefs`,[app])).rows[0];return Object.fromEntries(Object.entries(r).map(([k,v])=>[k,number(v)]));
  }
  function state(m,want){if(m.state!==want)throw new Error('Notification owner migration state mismatch');}
  async function status(db,app){return view((await db.query(`SELECT * FROM ${campaign} WHERE application_id=$1`,[app])).rows[0]);}
  return {
    async begin(c){return tx(c,async(db,app,m)=>{
      if(m&&(m.state!=='done'||m.target_tag!==c.sourceTag||m.source_tag===c.targetTag))throw new Error('Notification owner campaign mismatch');
      if((await db.query(`SELECT 1 FROM ${mapping} WHERE application_id=$1 LIMIT 1`,[app])).rowCount)throw new Error('Owner mapping not empty');
      if((await counts(db,app)).processing)throw new Error('Notification processing jobs remain');
      if(m)await db.query(`UPDATE ${campaign} SET source_tag=$2,target_tag=$3,state='staging',jobs=0,owned_jobs=0,prefs=0,moved_jobs=0,moved_prefs=0 WHERE application_id=$1`,[app,c.sourceTag,c.targetTag]);
      else await db.query(`INSERT INTO ${campaign}(application_id,source_tag,target_tag,state) VALUES($1,$2,$3,'staging')`,[app,c.sourceTag,c.targetTag]);
      return status(db,app);
    },true);},
    async stage(c,entries){if(!Array.isArray(entries)||entries.length<1||entries.length>1000||!entries.every(r=>hex(r?.source)&&hex(r?.target)&&r.source!==r.target))throw new TypeError('Invalid owner mapping');return tx(c,async(db,app,m)=>{
      state(m,'staging');
      for(const r of entries){
        const prev=(await db.query(`SELECT target_digest FROM ${mapping} WHERE application_id=$1 AND source_digest=$2`,[app,r.source])).rows[0];
        if(prev){if(prev.target_digest!==r.target)throw new Error('Owner mapping conflict');continue;}
        await db.query(`INSERT INTO ${mapping}(application_id,source_digest,target_digest) VALUES($1,$2,$3)`,[app,r.source,r.target]);
      }return {mapped:entries.length};
    });},
    async seal(c){return tx(c,async(db,app,m)=>{
      state(m,'staging');const r=await counts(db,app);if(r.processing)throw new Error('Notification processing jobs remain');
      if((await db.query(`SELECT 1 FROM ${mapping} a JOIN ${mapping} b ON a.application_id=b.application_id AND a.target_digest=b.source_digest WHERE a.application_id=$1 LIMIT 1`,[app])).rowCount)throw new Error('Owner mapping collision');
      for(const table of [jobs,prefs])if((await db.query(`SELECT 1 FROM ${table} r WHERE r.application_id=$1 AND r.owner_digest IS NOT NULL AND NOT EXISTS(SELECT 1 FROM ${mapping} m WHERE m.application_id=r.application_id AND m.source_digest=r.owner_digest) LIMIT 1`,[app])).rowCount)throw new Error('Unknown notification owner');
      await db.query(`UPDATE ${campaign} SET state='running',jobs=$2,owned_jobs=$3,prefs=$4 WHERE application_id=$1`,[app,r.jobs,r.owned_jobs,r.prefs]);return status(db,app);
    });},
    async move(c,limit){if(!Number.isInteger(limit)||limit<1||limit>50)throw new TypeError('Invalid owner migration limit');return tx(c,async(db,app,m)=>{
      state(m,'running');const r=(await db.query(`SELECT source_digest,target_digest FROM ${mapping} WHERE application_id=$1 ORDER BY source_digest LIMIT 1 FOR UPDATE`,[app])).rows[0];
      if(!r)return {...view(m),batchMoved:0,hasMapping:false};
      const a=[app,r.source_digest,r.target_digest];
      const j=(await db.query(`WITH selected AS (SELECT job_id FROM ${jobs} WHERE application_id=$1 AND owner_digest=$2 AND status<>'processing' ORDER BY job_id LIMIT $4 FOR UPDATE) UPDATE ${jobs} j SET owner_digest=$3 FROM selected s WHERE j.application_id=$1 AND j.job_id=s.job_id AND j.owner_digest=$2`,[...a,limit])).rowCount;
      const p=j===limit?0:(await db.query(`WITH selected AS (SELECT preference_key FROM ${prefs} WHERE application_id=$1 AND owner_digest=$2 ORDER BY preference_key LIMIT $4 FOR UPDATE) UPDATE ${prefs} p SET owner_digest=$3 FROM selected s WHERE p.application_id=$1 AND p.owner_digest=$2 AND p.preference_key=s.preference_key`,[...a,limit-j])).rowCount;
      const remaining=(await db.query(`SELECT 1 FROM ${jobs} WHERE application_id=$1 AND owner_digest=$2 UNION ALL SELECT 1 FROM ${prefs} WHERE application_id=$1 AND owner_digest=$2 LIMIT 1`,a.slice(0,2))).rowCount;
      if(!remaining)await db.query(`DELETE FROM ${mapping} WHERE application_id=$1 AND source_digest=$2`,a.slice(0,2));
      else if(j+p===0)throw new Error('Owner migration blocked');
      await db.query(`UPDATE ${campaign} SET moved_jobs=moved_jobs+$2,moved_prefs=moved_prefs+$3 WHERE application_id=$1`,[app,j,p]);
      return {...await status(db,app),batchMoved:j+p,hasMapping:true};
    });},
    async status(c){return tx(c,async(db,app,m)=>view(m));},
    async finish(c){return tx(c,async(db,app,m)=>{
      state(m,'running');const r=await counts(db,app);
      if(r.processing||r.jobs!==number(m.jobs)||r.owned_jobs!==number(m.owned_jobs)||r.prefs!==number(m.prefs)||number(m.moved_jobs)!==r.owned_jobs||number(m.moved_prefs)!==r.prefs||(await db.query(`SELECT 1 FROM ${mapping} WHERE application_id=$1 LIMIT 1`,[app])).rowCount)throw new Error('Notification owner migration incomplete');
      await db.query(`UPDATE ${campaign} SET state='done' WHERE application_id=$1`,[app]);return status(db,app);
    });}
  };
}
