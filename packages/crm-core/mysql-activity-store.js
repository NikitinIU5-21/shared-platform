export function createMysqlActivityStore(pool){
 const ids=s=>[s.applicationId,s.workspaceId,s.contactId];
 const stamp=v=>new Date(v).toISOString().slice(0,23).replace('T',' ');
 return {
 async insert(s,row){
  const db=await pool.getConnection();let discard=false;
  try{
   await db.beginTransaction();
   const [parent]=await db.execute("SELECT contact_id FROM crm_contacts WHERE application_id=? AND workspace_id=? AND contact_id=? AND status='active' FOR UPDATE",ids(s));
   if(parent.length!==1)throw Error('CRM active contact required');
   await db.execute('INSERT INTO crm_activities(application_id,workspace_id,contact_id,activity_id,actor_id,kind,envelope,occurred_at,recorded_at) VALUES(?,?,?,?,?,?,?,?,?)',[...ids(s),s.activityId,s.actorId,s.kind,JSON.stringify(row.envelope),stamp(row.occurredAt),stamp(row.recordedAt)]);
   await db.commit();
  }catch(e){discard=true;try{await db.rollback()}catch{}throw e}finally{if(discard)db.destroy();else db.release()}
 },
 async list(s,{after,limit}){
  if(!Number.isSafeInteger(limit)||limit<1||limit>101)throw Error('Invalid CRM activity page limit');
  const args=ids(s);
  const cursor=after===null?'':' AND a.activity_id>?';if(after!==null)args.push(after);
  const sql="SELECT a.application_id,a.workspace_id,a.contact_id,a.activity_id,a.actor_id,a.kind,DATE_FORMAT(a.occurred_at,'%Y-%m-%dT%H:%i:%s.%fZ') AS occurred_at,DATE_FORMAT(a.recorded_at,'%Y-%m-%dT%H:%i:%s.%fZ') AS recorded_at FROM crm_activities a JOIN crm_contacts c USING(application_id,workspace_id,contact_id) WHERE a.application_id=? AND a.workspace_id=? AND a.contact_id=? AND c.status='active'"+cursor+" ORDER BY a.activity_id LIMIT "+limit;
  const [rows]=await pool.execute(sql,args);
  return rows.map(a=>({applicationId:a.application_id,workspaceId:a.workspace_id,contactId:a.contact_id,activityId:a.activity_id,actorId:a.actor_id,kind:a.kind,occurredAt:new Date(a.occurred_at).toISOString(),recordedAt:new Date(a.recorded_at).toISOString()}));
 },
 async get(s){
  const [rows]=await pool.execute("SELECT a.*,DATE_FORMAT(a.occurred_at,'%Y-%m-%dT%H:%i:%s.%fZ') AS occurred_iso,DATE_FORMAT(a.recorded_at,'%Y-%m-%dT%H:%i:%s.%fZ') AS recorded_iso FROM crm_activities a JOIN crm_contacts c USING(application_id,workspace_id,contact_id) WHERE a.application_id=? AND a.workspace_id=? AND a.contact_id=? AND a.activity_id=? AND a.kind=? AND c.status='active'",[...ids(s),s.activityId,s.kind]);
  const a=rows[0];if(!a)return null;
  return {applicationId:a.application_id,workspaceId:a.workspace_id,contactId:a.contact_id,activityId:a.activity_id,actorId:a.actor_id,kind:a.kind,envelope:typeof a.envelope==='string'?JSON.parse(a.envelope):a.envelope,occurredAt:new Date(a.occurred_iso).toISOString(),recordedAt:new Date(a.recorded_iso).toISOString()};
 }
 };
}
