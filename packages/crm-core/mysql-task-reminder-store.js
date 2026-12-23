export function createMysqlTaskReminderStore(pool){
 return {async withDueReminder(s,dispatch){
  const db=await pool.getConnection();let discard=false;
  const query=async(sql,args)=>{const [rows]=await db.execute(sql,args);return {rows,rowCount:Array.isArray(rows)?rows.length:rows.affectedRows};};
  try{
   await db.beginTransaction();
   const args=[s.applicationId,s.workspaceId];
   const candidate=await query("SELECT r.task_id,r.task_revision,t.contact_id FROM crm_task_reminders r JOIN crm_tasks t USING(application_id,workspace_id,task_id) WHERE r.application_id=? AND r.workspace_id=? AND r.state='pending' AND r.scheduled_at<=UTC_TIMESTAMP(3) ORDER BY r.scheduled_at,r.task_id,r.task_revision LIMIT 1",args);
   let processed=false;
   if(candidate.rowCount){
    const c=candidate.rows[0];
    const parent=await query("SELECT status FROM crm_contacts WHERE application_id=? AND workspace_id=? AND contact_id=? FOR UPDATE",[...args,c.contact_id]);
    const task=await query("SELECT * FROM crm_tasks WHERE application_id=? AND workspace_id=? AND task_id=? FOR UPDATE",[...args,c.task_id]);
    const t=task.rows[0];
    const staff=t?await query("SELECT active FROM crm_staff_memberships WHERE application_id=? AND workspace_id=? AND staff_id=? FOR UPDATE",[...args,t.assignee_id]):{rows:[]};
    const ledger=await query("SELECT * FROM crm_task_reminders WHERE application_id=? AND workspace_id=? AND task_id=? AND task_revision=? AND state='pending' AND scheduled_at<=UTC_TIMESTAMP(3) FOR UPDATE",[...args,c.task_id,c.task_revision]);
    if(ledger.rowCount){
     const r=ledger.rows[0];
     const valid=parent.rows[0]?.status==='active'&&t?.status==='open'&&String(t.revision)===String(r.task_revision)&&t.assignee_id===r.assignee_id&&(staff.rows[0]?.active===1||staff.rows[0]?.active===true);
     if(valid){
      if(await dispatch({applicationId:r.application_id,workspaceId:r.workspace_id,taskId:r.task_id,taskRevision:Number(r.task_revision),assigneeId:r.assignee_id,state:r.state})!==true)throw Error('CRM reminder dispatch failed');
      await query("UPDATE crm_task_reminders SET state='queued',queued_at=UTC_TIMESTAMP(3) WHERE application_id=? AND workspace_id=? AND task_id=? AND task_revision=?",[...args,c.task_id,c.task_revision]);processed=true;
     }else await query("UPDATE crm_task_reminders SET state='cancelled' WHERE application_id=? AND workspace_id=? AND task_id=? AND task_revision=?",[...args,c.task_id,c.task_revision]);
    }
   }
   await db.commit();return {processed};
  }catch(e){discard=true;try{await db.rollback()}catch{}throw e}finally{if(discard)db.destroy();else db.release()}
 }};
}
