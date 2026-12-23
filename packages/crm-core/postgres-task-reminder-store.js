export function createPostgresTaskReminderStore(pool){
 return {async withDueReminder(s,dispatch){
  const db=await pool.connect();let discard=false;
  try{
   await db.query('BEGIN');
   const args=[s.applicationId,s.workspaceId];
   const candidate=await db.query("SELECT r.task_id,r.task_revision,t.contact_id FROM crm_task_reminders r JOIN crm_tasks t USING(application_id,workspace_id,task_id) WHERE r.application_id=$1 AND r.workspace_id=$2 AND r.state='pending' AND r.scheduled_at<=CURRENT_TIMESTAMP ORDER BY r.scheduled_at,r.task_id,r.task_revision LIMIT 1",args);
   let processed=false;
   if(candidate.rowCount){
    const c=candidate.rows[0];
    const parent=await db.query("SELECT status FROM crm_contacts WHERE application_id=$1 AND workspace_id=$2 AND contact_id=$3 FOR UPDATE",[...args,c.contact_id]);
    const task=await db.query("SELECT * FROM crm_tasks WHERE application_id=$1 AND workspace_id=$2 AND task_id=$3 FOR UPDATE",[...args,c.task_id]);
    const t=task.rows[0];
    const staff=t?await db.query("SELECT active FROM crm_staff_memberships WHERE application_id=$1 AND workspace_id=$2 AND staff_id=$3 FOR UPDATE",[...args,t.assignee_id]):{rows:[]};
    const ledger=await db.query("SELECT * FROM crm_task_reminders WHERE application_id=$1 AND workspace_id=$2 AND task_id=$3 AND task_revision=$4 AND state='pending' AND scheduled_at<=CURRENT_TIMESTAMP FOR UPDATE",[...args,c.task_id,c.task_revision]);
    if(ledger.rowCount){
     const r=ledger.rows[0];
     const valid=parent.rows[0]?.status==='active'&&t?.status==='open'&&String(t.revision)===String(r.task_revision)&&t.assignee_id===r.assignee_id&&staff.rows[0]?.active===true;
     if(valid){
      if(await dispatch({applicationId:r.application_id,workspaceId:r.workspace_id,taskId:r.task_id,taskRevision:Number(r.task_revision),assigneeId:r.assignee_id,state:r.state})!==true)throw Error('CRM reminder dispatch failed');
      await db.query("UPDATE crm_task_reminders SET state='queued',queued_at=CURRENT_TIMESTAMP WHERE application_id=$1 AND workspace_id=$2 AND task_id=$3 AND task_revision=$4",[...args,c.task_id,c.task_revision]);processed=true;
     }else await db.query("UPDATE crm_task_reminders SET state='cancelled' WHERE application_id=$1 AND workspace_id=$2 AND task_id=$3 AND task_revision=$4",[...args,c.task_id,c.task_revision]);
    }
   }
   await db.query('COMMIT');return {processed};
  }catch(e){discard=true;try{await db.query('ROLLBACK')}catch{}throw e}finally{db.release(discard)}
 }};
}
