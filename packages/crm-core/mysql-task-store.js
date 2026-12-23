export function createMysqlTaskStore(pool){
 const ids=s=>[s.applicationId,s.workspaceId,s.contactId,s.taskId];
 const where='application_id=? AND workspace_id=? AND contact_id=? AND task_id=?';
 const stamp=v=>v===null?null:new Date(v).toISOString().slice(0,23).replace('T',' ');
 const iso=v=>v===null?null:new Date(v).toISOString();
 const dates=['due_at','reminder_at','created_at','updated_at'].map(k=>"DATE_FORMAT(t."+k+",'%Y-%m-%dT%H:%i:%s.%fZ') AS "+k+"_iso").join(',');
 const row=a=>({applicationId:a.application_id,workspaceId:a.workspace_id,contactId:a.contact_id,taskId:a.task_id,actorId:a.actor_id,assigneeId:a.assignee_id,envelope:typeof a.envelope==='string'?JSON.parse(a.envelope):a.envelope,status:a.status,revision:Number(a.revision),dueAt:iso(a.due_at_iso),reminderAt:iso(a.reminder_at_iso),createdAt:iso(a.created_at_iso),updatedAt:iso(a.updated_at_iso)});
 async function tx(work){
  const db=await pool.getConnection();let discard=false;
  try{await db.beginTransaction();const result=await work(db);await db.commit();return result}
  catch(e){discard=true;try{await db.rollback()}catch{}throw e}finally{if(discard)db.destroy();else db.release()}
 }
 async function parent(db,s){
  const [p]=await db.execute("SELECT contact_id FROM crm_contacts WHERE application_id=? AND workspace_id=? AND contact_id=? AND status='active' FOR UPDATE",ids(s).slice(0,3));
  if(p.length!==1)throw Error('CRM active contact required');
 }
 async function staff(db,s,assignee){
  const [p]=await db.execute('SELECT staff_id FROM crm_staff_memberships WHERE application_id=? AND workspace_id=? AND staff_id=? AND active=true FOR UPDATE',[s.applicationId,s.workspaceId,assignee]);
  if(p.length!==1)throw Error('CRM active staff required');
 }
 async function read(db,s){
  const [rows]=await db.execute('SELECT t.*,'+dates+' FROM crm_tasks t WHERE '+where,ids(s));
  if(rows.length!==1)throw Error('CRM task missing');return row(rows[0]);
 }
 async function reminders(db,s,r){
  await db.execute("UPDATE crm_task_reminders SET state='cancelled' WHERE application_id=? AND workspace_id=? AND task_id=? AND state='pending'",[s.applicationId,s.workspaceId,s.taskId]);
  if(r.status==='open'&&r.reminderAt!==null)await db.execute("INSERT INTO crm_task_reminders(application_id,workspace_id,task_id,task_revision,assignee_id,scheduled_at,state) VALUES(?,?,?,?,?,?,'pending')",[s.applicationId,s.workspaceId,s.taskId,r.revision,r.assigneeId,stamp(r.reminderAt)]);
 }
 async function audit(db,s,r){
  await db.execute('INSERT INTO crm_task_audit(application_id,workspace_id,task_id,actor_id,action,status,revision,occurred_at) VALUES(?,?,?,?,?,?,?,UTC_TIMESTAMP(3))',[s.applicationId,s.workspaceId,s.taskId,s.actorId,s.action,r.status,r.revision]);
 }
 return {
 insert:(s,r)=>tx(async db=>{
  await parent(db,s);await staff(db,s,r.assigneeId);
  await db.execute("INSERT INTO crm_tasks(application_id,workspace_id,contact_id,task_id,actor_id,assignee_id,envelope,status,due_at,reminder_at,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,'open',?,?,1,?,?)",[...ids(s),s.actorId,r.assigneeId,JSON.stringify(r.envelope),stamp(r.dueAt),stamp(r.reminderAt),stamp(r.createdAt),stamp(r.createdAt)]);
  const result=await read(db,s);await audit(db,s,result);await reminders(db,s,result);return result;
 }),
 update:(s,expected,r)=>tx(async db=>{
  await parent(db,s);
  const [old]=await db.execute('SELECT revision,status FROM crm_tasks WHERE '+where+' FOR UPDATE',ids(s));
  if(old.length!==1||Number(old[0].revision)!==expected||old[0].status!=='open')throw Error('CRM task revision or state conflict');
  if(s.action==='task.update'){
   await staff(db,s,r.assigneeId);
   await db.execute('UPDATE crm_tasks SET assignee_id=?,envelope=?,due_at=?,reminder_at=?,updated_at=?,revision=revision+1 WHERE '+where,[r.assigneeId,JSON.stringify(r.envelope),stamp(r.dueAt),stamp(r.reminderAt),stamp(r.updatedAt),...ids(s)]);
  }else{
   const status=s.action==='task.complete'?'completed':s.action==='task.cancel'?'cancelled':null;
   if(status===null||r.status!==status)throw Error('Invalid CRM task transition');
   await db.execute('UPDATE crm_tasks SET status=?,updated_at=?,revision=revision+1 WHERE '+where,[status,stamp(r.updatedAt),...ids(s)]);
  }
  const result=await read(db,s);await audit(db,s,result);await reminders(db,s,result);return result;
 }),
 async get(s){
  const [rows]=await pool.execute("SELECT t.*,"+dates+" FROM crm_tasks t JOIN crm_contacts c USING(application_id,workspace_id,contact_id) WHERE t.application_id=? AND t.workspace_id=? AND t.contact_id=? AND t.task_id=? AND c.status='active'",ids(s));
  return rows.length===0?null:row(rows[0]);
 }
 };
}
