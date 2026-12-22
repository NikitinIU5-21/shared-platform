export function createMysqlAssignmentStore(pool){
 return {async setAssignment(s){
  const db=await pool.getConnection();let discard=false;
  const ids=[s.applicationId,s.workspaceId,s.contactId];
  try{
   await db.beginTransaction();
   const [parent]=await db.execute("SELECT contact_id FROM crm_contacts WHERE application_id=? AND workspace_id=? AND contact_id=? AND status='active' FOR UPDATE",ids);
   if(parent.length!==1)throw Error('CRM active contact required');
   if(s.assigneeId!==null){
    const [staff]=await db.execute('SELECT staff_id FROM crm_staff_memberships WHERE application_id=? AND workspace_id=? AND staff_id=? AND active=true FOR UPDATE',[...ids.slice(0,2),s.assigneeId]);
    if(staff.length!==1)throw Error('CRM active staff required');
   }
   const [current]=await db.execute('SELECT revision FROM crm_contact_assignments WHERE application_id=? AND workspace_id=? AND contact_id=? FOR UPDATE',ids);
   const revision=Number(current[0]?.revision??0);
   if(revision!==s.expectedRevision)throw Error('CRM assignment revision conflict');
   const next=revision+1;
   if(current.length)await db.execute('UPDATE crm_contact_assignments SET assignee_id=?,revision=?,updated_at=UTC_TIMESTAMP(3) WHERE application_id=? AND workspace_id=? AND contact_id=?',[s.assigneeId,next,...ids]);
   else await db.execute('INSERT INTO crm_contact_assignments(application_id,workspace_id,contact_id,assignee_id,revision,updated_at) VALUES(?,?,?,?,?,UTC_TIMESTAMP(3))',[...ids,s.assigneeId,next]);
   await db.execute('INSERT INTO crm_assignment_audit(application_id,workspace_id,contact_id,actor_id,assignee_id,revision,occurred_at) VALUES(?,?,?,?,?,?,UTC_TIMESTAMP(3))',[...ids,s.actorId,s.assigneeId,next]);
   await db.commit();
   return {applicationId:s.applicationId,workspaceId:s.workspaceId,contactId:s.contactId,assigneeId:s.assigneeId,revision:next};
  }catch(error){discard=true;try{await db.rollback()}catch{}throw error}
  finally{if(discard)db.destroy();else db.release()}
 }};
}
