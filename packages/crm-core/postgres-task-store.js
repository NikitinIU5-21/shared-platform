export function createPostgresTaskStore(pool){
 const ids=s=>[s.applicationId,s.workspaceId,s.contactId,s.taskId];
 const where='application_id=$1 AND workspace_id=$2 AND contact_id=$3 AND task_id=$4';
 const iso=v=>v===null?null:new Date(v).toISOString();
 const row=a=>({applicationId:a.application_id,workspaceId:a.workspace_id,contactId:a.contact_id,taskId:a.task_id,actorId:a.actor_id,assigneeId:a.assignee_id,envelope:a.envelope,status:a.status,revision:Number(a.revision),dueAt:iso(a.due_at),reminderAt:iso(a.reminder_at),createdAt:iso(a.created_at),updatedAt:iso(a.updated_at)});
 async function tx(work){
  const db=await pool.connect();let discard=false;
  try{await db.query('BEGIN');const result=await work(db);await db.query('COMMIT');return result}
  catch(e){discard=true;try{await db.query('ROLLBACK')}catch{}throw e}finally{db.release(discard)}
 }
 async function parent(db,s){
  const p=await db.query("SELECT contact_id FROM crm_contacts WHERE application_id=$1 AND workspace_id=$2 AND contact_id=$3 AND status='active' FOR UPDATE",ids(s).slice(0,3));
  if(p.rowCount!==1)throw Error('CRM active contact required');
 }
 async function staff(db,s,assignee){
  const p=await db.query('SELECT staff_id FROM crm_staff_memberships WHERE application_id=$1 AND workspace_id=$2 AND staff_id=$3 AND active=true FOR UPDATE',[s.applicationId,s.workspaceId,assignee]);
  if(p.rowCount!==1)throw Error('CRM active staff required');
 }
 async function reminders(db,s,r){
  await db.query("UPDATE crm_task_reminders SET state='cancelled' WHERE application_id=$1 AND workspace_id=$2 AND task_id=$3 AND state='pending'",[s.applicationId,s.workspaceId,s.taskId]);
  if(r.status==='open'&&r.reminderAt!==null)await db.query("INSERT INTO crm_task_reminders(application_id,workspace_id,task_id,task_revision,assignee_id,scheduled_at,state) VALUES($1,$2,$3,$4,$5,$6,'pending')",[s.applicationId,s.workspaceId,s.taskId,r.revision,r.assigneeId,r.reminderAt]);
 }
 async function audit(db,s,r){
  await db.query('INSERT INTO crm_task_audit(application_id,workspace_id,task_id,actor_id,action,status,revision,occurred_at) VALUES($1,$2,$3,$4,$5,$6,$7,CURRENT_TIMESTAMP)',[s.applicationId,s.workspaceId,s.taskId,s.actorId,s.action,r.status,r.revision]);
 }
 return {
 insert:(s,r)=>tx(async db=>{
  await parent(db,s);await staff(db,s,r.assigneeId);
  const q=await db.query("INSERT INTO crm_tasks(application_id,workspace_id,contact_id,task_id,actor_id,assignee_id,envelope,status,due_at,reminder_at,revision,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,'open',$8,$9,1,$10,$10) RETURNING *",[...ids(s),s.actorId,r.assigneeId,JSON.stringify(r.envelope),r.dueAt,r.reminderAt,r.createdAt]);
  const result=row(q.rows[0]);await audit(db,s,result);await reminders(db,s,result);return result;
 }),
 update:(s,expected,r)=>tx(async db=>{
  await parent(db,s);
  const old=await db.query('SELECT revision,status FROM crm_tasks WHERE '+where+' FOR UPDATE',ids(s));
  if(old.rowCount!==1||Number(old.rows[0].revision)!==expected||old.rows[0].status!=='open')throw Error('CRM task revision or state conflict');
  let q;
  if(s.action==='task.update'){
   await staff(db,s,r.assigneeId);
   q=await db.query('UPDATE crm_tasks SET assignee_id=$5,envelope=$6::jsonb,due_at=$7,reminder_at=$8,updated_at=$9,revision=revision+1 WHERE '+where+' RETURNING *',[...ids(s),r.assigneeId,JSON.stringify(r.envelope),r.dueAt,r.reminderAt,r.updatedAt]);
  }else{
   const status=s.action==='task.complete'?'completed':s.action==='task.cancel'?'cancelled':null;
   if(status===null||r.status!==status)throw Error('Invalid CRM task transition');
   q=await db.query('UPDATE crm_tasks SET status=$5,updated_at=$6,revision=revision+1 WHERE '+where+' RETURNING *',[...ids(s),status,r.updatedAt]);
  }
  const result=row(q.rows[0]);await audit(db,s,result);await reminders(db,s,result);return result;
 }),
 async get(s){
  const q=await pool.query("SELECT t.* FROM crm_tasks t JOIN crm_contacts c USING(application_id,workspace_id,contact_id) WHERE t.application_id=$1 AND t.workspace_id=$2 AND t.contact_id=$3 AND t.task_id=$4 AND c.status='active'",ids(s));
  return q.rowCount===0?null:row(q.rows[0]);
 }
 };
}
