const columns="application_id AS applicationId, workspace_id AS workspaceId, contact_id AS id, display_name AS displayName, status, revision, DATE_FORMAT(created_at,'%Y-%m-%dT%H:%i:%s.%fZ') AS createdAt, DATE_FORMAT(updated_at,'%Y-%m-%dT%H:%i:%s.%fZ') AS updatedAt";
const normalize=r=>r?{...r,revision:Number(r.revision),createdAt:new Date(r.createdAt).toISOString(),updatedAt:new Date(r.updatedAt).toISOString()}:null;
const stamp=v=>new Date(v).toISOString().slice(0,23).replace('T',' ');
export function createMysqlContactStore(pool,{maintenanceBarrier}={}){
 if(maintenanceBarrier!==undefined&&typeof maintenanceBarrier?.withSharedTransaction!=='function')throw new TypeError('Invalid CRM transaction barrier');
 async function get(db,s,id){const [rows]=await db.execute('SELECT '+columns+' FROM crm_contacts WHERE application_id=? AND workspace_id=? AND contact_id=?',[s.applicationId,s.workspaceId,id]);return normalize(rows[0]);}
 async function mutate(s,action,work){
  if(maintenanceBarrier){return maintenanceBarrier.withSharedTransaction(s,async db=>{const row=await work(db);await db.execute('INSERT INTO crm_contact_audit(application_id,workspace_id,contact_id,actor_id,action,revision,occurred_at) VALUES(?,?,?,?,?,?,UTC_TIMESTAMP(3))',[s.applicationId,s.workspaceId,row.id,s.actorId,action,row.revision]);return row;});}
  const db=await pool.getConnection();let discard=false;
  try{
   await db.beginTransaction();const row=await work(db);
   await db.execute('INSERT INTO crm_contact_audit(application_id,workspace_id,contact_id,actor_id,action,revision,occurred_at) VALUES(?,?,?,?,?,?,UTC_TIMESTAMP(3))',[s.applicationId,s.workspaceId,row.id,s.actorId,action,row.revision]);
   await db.commit();return row;
  }catch(e){discard=true;try{await db.rollback();}catch{}throw e;}finally{if(discard)db.destroy();else db.release();}
 }
 return {
 async create(s,c){return mutate(s,'contact.create',async db=>{await db.execute('INSERT INTO crm_contacts(application_id,workspace_id,contact_id,display_name,status,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)',[s.applicationId,s.workspaceId,c.id,c.displayName,c.status,c.revision,stamp(c.createdAt),stamp(c.updatedAt)]);return get(db,s,c.id);});},
 async get(s,id){return get(pool,s,id);},
 async update(s,id,revision,patch){const archive=patch.status==='archived';return mutate(s,archive?'contact.archive':'contact.update',async db=>{
 const [result]=await db.execute('UPDATE crm_contacts SET '+(archive?"status='archived'":"display_name=?")+", updated_at=?, revision=revision+1 WHERE application_id=? AND workspace_id=? AND contact_id=? AND revision=? AND status='active'",[...(archive?[]:[patch.displayName]),stamp(patch.updatedAt),s.applicationId,s.workspaceId,id,revision]);
 if(result.affectedRows!==1)throw new Error('Contact conflict');return get(db,s,id);
 });},
 async replaceDisplayName(s,id,revision,original,sealed){await mutate(s,'contact.update',async db=>{const [r]=await db.execute('UPDATE crm_contacts SET display_name=?, revision=revision+1 WHERE application_id=? AND workspace_id=? AND contact_id=? AND revision=? AND BINARY display_name=BINARY ?',[sealed,s.applicationId,s.workspaceId,id,revision,original]);if(r.affectedRows!==1)throw new Error('CRM migration conflict');return get(db,s,id);});return true;},
 async list(s,{after,limit}){if(!Number.isInteger(limit)||limit<1||limit>100)throw new TypeError('Invalid limit');const [rows]=await pool.execute('SELECT '+columns+' FROM crm_contacts WHERE application_id=? AND workspace_id=?'+(after===null?'':' AND contact_id>?')+' ORDER BY contact_id LIMIT '+(limit+1),[s.applicationId,s.workspaceId,...(after===null?[]:[after])]);const done=rows.length<=limit;const entries=rows.slice(0,limit).map(normalize);return {entries,done,nextAfter:done?null:entries.at(-1).id};}
 };
}

// Internal only: db is the transaction connection supplied by the exclusive barrier.
// No pool acquisition, begin, commit or rollback in this adapter.
export function createMysqlDisplayNameMigrationStore(db){
 return {
  async list(s,{after,limit}){
   if(!Number.isInteger(limit)||limit<1||limit>100)throw new TypeError('Invalid limit');
   const [rows]=await db.execute('SELECT '+columns+' FROM crm_contacts WHERE application_id=? AND workspace_id=?'+(after===null?'':' AND contact_id>?')+' ORDER BY contact_id LIMIT '+(limit+1),[s.applicationId,s.workspaceId,...(after===null?[]:[after])]);
   const done=rows.length<=limit,entries=rows.slice(0,limit).map(normalize);
   return {entries,done,nextAfter:done?null:entries.at(-1).id};
  },
  async replaceDisplayName(s,id,revision,original,sealed){
   if(!Number.isSafeInteger(revision)||revision<1||revision>=Number.MAX_SAFE_INTEGER)throw new Error('Invalid migration revision');
   const [r]=await db.execute('UPDATE crm_contacts SET display_name=?,revision=revision+1 WHERE application_id=? AND workspace_id=? AND contact_id=? AND revision=? AND BINARY display_name=BINARY ?',[sealed,s.applicationId,s.workspaceId,id,revision,original]);
   if(r.affectedRows!==1)throw new Error('CRM migration conflict');
   await db.execute("INSERT INTO crm_contact_audit(application_id,workspace_id,contact_id,actor_id,action,revision,occurred_at) VALUES(?,?,?,?,'contact.update',?,UTC_TIMESTAMP(3))",[s.applicationId,s.workspaceId,id,s.actorId,revision+1]);
   return true;
  }
 };
}
