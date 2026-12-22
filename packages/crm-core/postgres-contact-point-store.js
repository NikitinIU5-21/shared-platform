export function createPostgresContactPointStore(pool){
 const keys=s=>[s.applicationId,s.workspaceId,s.contactId,s.pointId,s.kind];
 const row=r=>({pointId:r.point_id,contactId:r.contact_id,kind:r.kind,envelope:r.envelope,revision:Number(r.revision),verificationState:r.verification_state,createdAt:new Date(r.created_at).toISOString(),updatedAt:new Date(r.updated_at).toISOString()});
 async function mutate(s,action,work){
  const db=await pool.connect();let discard=false;
  try{
   await db.query('BEGIN');
   const parent=await db.query("SELECT contact_id FROM crm_contacts WHERE application_id=$1 AND workspace_id=$2 AND contact_id=$3 AND status='active' FOR UPDATE",keys(s).slice(0,3));
   if(parent.rowCount!==1)throw Error('Contact unavailable');
   const result=await work(db);
   if(result.rowCount!==1)throw Error('Contact point conflict');
   const r=row(result.rows[0]);
   await db.query('INSERT INTO crm_contact_point_audit(application_id,workspace_id,point_id,actor_id,action,revision,occurred_at) VALUES($1,$2,$3,$4,$5,$6,CURRENT_TIMESTAMP)',[s.applicationId,s.workspaceId,s.pointId,s.actorId,action,r.revision]);
   await db.query('COMMIT');return r;
  }catch(e){discard=true;try{await db.query('ROLLBACK');}catch{}throw e;}finally{db.release(discard);}
 }
 return {
 async insert(s,r){
  return mutate(s,'contactPoint.create',db=>db.query("INSERT INTO crm_contact_points(application_id,workspace_id,contact_id,point_id,kind,envelope,verification_state,revision,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6::jsonb,'unverified',1,$7,$7) RETURNING *",[...keys(s),JSON.stringify(r.envelope),r.createdAt]));
 },
 async get(s){
  const result=await pool.query("SELECT p.* FROM crm_contact_points p JOIN crm_contacts c USING(application_id,workspace_id,contact_id) WHERE p.application_id=$1 AND p.workspace_id=$2 AND p.contact_id=$3 AND p.point_id=$4 AND p.kind=$5 AND c.status='active'",keys(s));
  return result.rowCount===1?row(result.rows[0]):null;
 },
 async update(s,revision,patch){
  return mutate(s,'contactPoint.update',db=>db.query("UPDATE crm_contact_points SET envelope=$6::jsonb,verification_state='unverified',revision=revision+1,updated_at=$7 WHERE application_id=$1 AND workspace_id=$2 AND contact_id=$3 AND point_id=$4 AND kind=$5 AND revision=$8 RETURNING *",[...keys(s),JSON.stringify(patch.envelope),patch.updatedAt,revision]));
 }
 };
}
