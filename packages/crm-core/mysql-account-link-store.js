export function createMysqlAccountLinkStore(pool){
 return {async linkVerified(s){
  const db=await pool.getConnection();let discard=false;
  try{
   await db.beginTransaction();
   const [parent]=await db.execute("SELECT contact_id FROM crm_contacts WHERE application_id=? AND workspace_id=? AND contact_id=? AND status='active' FOR UPDATE",[s.applicationId,s.workspaceId,s.contactId]);
   if(parent.length!==1)throw Error('CRM active contact required');
   await db.execute('INSERT INTO crm_account_links(application_id,workspace_id,contact_id,account_id,evidence_id,actor_id,linked_at) VALUES(?,?,?,?,?,?,UTC_TIMESTAMP(3))',[s.applicationId,s.workspaceId,s.contactId,s.accountId,s.evidenceId,s.actorId]);
   const [rows]=await db.execute("SELECT DATE_FORMAT(linked_at,'%Y-%m-%dT%H:%i:%s.%fZ') AS linked_at FROM crm_account_links WHERE application_id=? AND workspace_id=? AND contact_id=?",[s.applicationId,s.workspaceId,s.contactId]);
   const row={applicationId:s.applicationId,workspaceId:s.workspaceId,contactId:s.contactId,accountId:s.accountId,linkedAt:new Date(rows[0].linked_at).toISOString()};
   await db.commit();return row;
  }catch(error){discard=true;try{await db.rollback()}catch{}throw error}
  finally{if(discard)db.destroy();else db.release()}
 }};
}
