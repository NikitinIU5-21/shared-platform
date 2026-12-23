export function createPostgresActivityStore(pool){
 const ids=s=>[s.applicationId,s.workspaceId,s.contactId];
 return {
 async insert(s,row){
  const db=await pool.connect();let discard=false;
  try{
   await db.query('BEGIN');
   const parent=await db.query("SELECT contact_id FROM crm_contacts WHERE application_id=$1 AND workspace_id=$2 AND contact_id=$3 AND status='active' FOR UPDATE",ids(s));
   if(parent.rowCount!==1)throw Error('CRM active contact required');
   await db.query('INSERT INTO crm_activities(application_id,workspace_id,contact_id,activity_id,actor_id,kind,envelope,occurred_at,recorded_at) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9)',[...ids(s),s.activityId,s.actorId,s.kind,JSON.stringify(row.envelope),row.occurredAt,row.recordedAt]);
   await db.query('COMMIT');
  }catch(e){discard=true;try{await db.query('ROLLBACK')}catch{}throw e}finally{db.release(discard)}
 },
 async get(s){
  const r=await pool.query("SELECT a.* FROM crm_activities a JOIN crm_contacts c USING(application_id,workspace_id,contact_id) WHERE a.application_id=$1 AND a.workspace_id=$2 AND a.contact_id=$3 AND a.activity_id=$4 AND a.kind=$5 AND c.status='active'",[...ids(s),s.activityId,s.kind]);
  const a=r.rows[0];if(!a)return null;
  return {applicationId:a.application_id,workspaceId:a.workspace_id,contactId:a.contact_id,activityId:a.activity_id,actorId:a.actor_id,kind:a.kind,envelope:a.envelope,occurredAt:new Date(a.occurred_at).toISOString(),recordedAt:new Date(a.recorded_at).toISOString()};
 }
 };
}
