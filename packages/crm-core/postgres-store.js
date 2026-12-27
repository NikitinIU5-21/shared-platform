const columns='application_id AS "applicationId", workspace_id AS "workspaceId", contact_id AS id, display_name AS "displayName", status, revision, created_at AS "createdAt", updated_at AS "updatedAt"';
const normalize=r=>r?{...r,revision:Number(r.revision),createdAt:new Date(r.createdAt).toISOString(),updatedAt:new Date(r.updatedAt).toISOString()}:null;
export function createPostgresContactStore(pool,{maintenanceBarrier}={}){
 if(maintenanceBarrier!==undefined&&typeof maintenanceBarrier?.withSharedTransaction!=='function')throw new TypeError('Invalid CRM transaction barrier');
 async function mutate(s,action,work){
  if(maintenanceBarrier){return maintenanceBarrier.withSharedTransaction(s,async db=>{const row=await work(db);await db.query('INSERT INTO crm_contact_audit(application_id,workspace_id,contact_id,actor_id,action,revision) VALUES($1,$2,$3,$4,$5,$6)',[s.applicationId,s.workspaceId,row.id,s.actorId,action,row.revision]);return normalize(row);});}
  const db=await pool.connect();let discard=false;
  try{
   await db.query('BEGIN');
   const row=await work(db);
   await db.query('INSERT INTO crm_contact_audit(application_id,workspace_id,contact_id,actor_id,action,revision) VALUES($1,$2,$3,$4,$5,$6)',[s.applicationId,s.workspaceId,row.id,s.actorId,action,row.revision]);
   await db.query('COMMIT');return normalize(row);
  }catch(e){discard=true;try{await db.query('ROLLBACK');}catch{}throw e;}finally{db.release(discard);}
 }
 return {
 async create(s,c){return mutate(s,'contact.create',async db=>(await db.query('INSERT INTO crm_contacts(application_id,workspace_id,contact_id,display_name,status,revision,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING '+columns,[s.applicationId,s.workspaceId,c.id,c.displayName,c.status,c.revision,c.createdAt,c.updatedAt])).rows[0]);},
 async get(s,id){return normalize((await pool.query('SELECT '+columns+' FROM crm_contacts WHERE application_id=$1 AND workspace_id=$2 AND contact_id=$3',[s.applicationId,s.workspaceId,id])).rows[0]);},
 async update(s,id,revision,patch){const archive=patch.status==='archived';return mutate(s,archive?'contact.archive':'contact.update',async db=>{
 const result=await db.query('UPDATE crm_contacts SET '+(archive?"status='archived', display_name=COALESCE($5::varchar,display_name)":"display_name=$5")+', updated_at=$6, revision=revision+1 WHERE application_id=$1 AND workspace_id=$2 AND contact_id=$3 AND revision=$4 AND status=\'active\' RETURNING '+columns,[s.applicationId,s.workspaceId,id,revision,archive?null:patch.displayName,patch.updatedAt]);
 if(result.rowCount!==1)throw new Error('Contact conflict');return result.rows[0];
 });},
 async replaceDisplayName(s,id,revision,original,sealed){await mutate(s,'contact.update',async db=>{const r=await db.query('UPDATE crm_contacts SET display_name=$5, revision=revision+1 WHERE application_id=$1 AND workspace_id=$2 AND contact_id=$3 AND revision=$4 AND display_name=$6 RETURNING '+columns,[s.applicationId,s.workspaceId,id,revision,sealed,original]);if(r.rowCount!==1)throw new Error('CRM migration conflict');return r.rows[0];});return true;},
 async list(s,{after,limit}){const result=await pool.query('SELECT '+columns+' FROM crm_contacts WHERE application_id=$1 AND workspace_id=$2 AND ($3::varchar IS NULL OR contact_id>$3) ORDER BY contact_id LIMIT $4',[s.applicationId,s.workspaceId,after,limit+1]);const done=result.rows.length<=limit;const entries=result.rows.slice(0,limit).map(normalize);return {entries,done,nextAfter:done?null:entries.at(-1).id};}
 };
}

// Internal only: db is the transaction connection supplied by the exclusive barrier.
export function createPostgresDisplayNameMigrationStore(db){
 return {
  async list(s,{after,limit}){
   if(!Number.isInteger(limit)||limit<1||limit>100)throw new TypeError('Invalid limit');
   const result=await db.query('SELECT '+columns+' FROM crm_contacts WHERE application_id=$1 AND workspace_id=$2 AND ($3::varchar IS NULL OR contact_id>$3) ORDER BY contact_id LIMIT $4',[s.applicationId,s.workspaceId,after,limit+1]);
   const done=result.rows.length<=limit,entries=result.rows.slice(0,limit).map(normalize);
   return {entries,done,nextAfter:done?null:entries.at(-1).id};
  },
  async replaceDisplayName(s,id,revision,original,sealed){
   if(!Number.isSafeInteger(revision)||revision<1||revision>=Number.MAX_SAFE_INTEGER)throw new Error('Invalid migration revision');
   const r=await db.query('UPDATE crm_contacts SET display_name=$5,revision=revision+1 WHERE application_id=$1 AND workspace_id=$2 AND contact_id=$3 AND revision=$4 AND display_name=$6',[s.applicationId,s.workspaceId,id,revision,sealed,original]);
   if(r.rowCount!==1)throw new Error('CRM migration conflict');
   await db.query("INSERT INTO crm_contact_audit(application_id,workspace_id,contact_id,actor_id,action,revision) VALUES($1,$2,$3,$4,'contact.update',$5)",[s.applicationId,s.workspaceId,id,s.actorId,revision+1]);
   return true;
  }
 };
}
