// The immutable link row records actor, evidence and time of the operation.
// Evidence IDs must be issued by the trusted verifier and unique per application.
export function createPostgresAccountLinkStore(pool){
 return {async linkVerified(s){
  const db=await pool.connect();let discard=false;
  try{
   await db.query('BEGIN');
   const parent=await db.query("SELECT contact_id FROM crm_contacts WHERE application_id=$1 AND workspace_id=$2 AND contact_id=$3 AND status='active' FOR UPDATE",[s.applicationId,s.workspaceId,s.contactId]);
   if(parent.rowCount!==1)throw Error('CRM active contact required');
   const result=await db.query('INSERT INTO crm_account_links(application_id,workspace_id,contact_id,account_id,evidence_id,actor_id,linked_at) VALUES($1,$2,$3,$4,$5,$6,CURRENT_TIMESTAMP) RETURNING linked_at',[s.applicationId,s.workspaceId,s.contactId,s.accountId,s.evidenceId,s.actorId]);
   const row={applicationId:s.applicationId,workspaceId:s.workspaceId,contactId:s.contactId,accountId:s.accountId,linkedAt:new Date(result.rows[0].linked_at).toISOString()};
   await db.query('COMMIT');return row;
  }catch(error){discard=true;try{await db.query('ROLLBACK')}catch{}throw error}
  finally{db.release(discard)}
 }};
}
