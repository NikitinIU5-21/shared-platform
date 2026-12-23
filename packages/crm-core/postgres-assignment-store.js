export function createPostgresAssignmentStore(pool){
 return {async setAssignment(s){
  const db=await pool.connect();let discard=false;
  const ids=[s.applicationId,s.workspaceId,s.contactId];
  try{
   await db.query('BEGIN');
   const parent=await db.query("SELECT contact_id FROM crm_contacts WHERE application_id=$1 AND workspace_id=$2 AND contact_id=$3 AND status='active' FOR UPDATE",ids);
   if(parent.rowCount!==1)throw Error('CRM active contact required');
   if(s.assigneeId!==null){
    const staff=await db.query('SELECT staff_id FROM crm_staff_memberships WHERE application_id=$1 AND workspace_id=$2 AND staff_id=$3 AND active=true FOR UPDATE',[...ids.slice(0,2),s.assigneeId]);
    if(staff.rowCount!==1)throw Error('CRM active staff required');
   }
   const current=await db.query('SELECT revision FROM crm_contact_assignments WHERE application_id=$1 AND workspace_id=$2 AND contact_id=$3 FOR UPDATE',ids);
   const revision=Number(current.rows[0]?.revision??0);
   if(revision!==s.expectedRevision)throw Error('CRM assignment revision conflict');
   const next=revision+1;
   await db.query('INSERT INTO crm_contact_assignments(application_id,workspace_id,contact_id,assignee_id,revision,updated_at) VALUES($1,$2,$3,$4,$5,CURRENT_TIMESTAMP) ON CONFLICT(application_id,workspace_id,contact_id) DO UPDATE SET assignee_id=EXCLUDED.assignee_id,revision=EXCLUDED.revision,updated_at=EXCLUDED.updated_at',[...ids,s.assigneeId,next]);
   await db.query('INSERT INTO crm_assignment_audit(application_id,workspace_id,contact_id,actor_id,assignee_id,revision,occurred_at) VALUES($1,$2,$3,$4,$5,$6,CURRENT_TIMESTAMP)',[...ids,s.actorId,s.assigneeId,next]);
   await db.query('COMMIT');
   return {applicationId:s.applicationId,workspaceId:s.workspaceId,contactId:s.contactId,assigneeId:s.assigneeId,revision:next};
  }catch(error){discard=true;try{await db.query('ROLLBACK')}catch{}throw error}
  finally{db.release(discard)}
 }};
}
