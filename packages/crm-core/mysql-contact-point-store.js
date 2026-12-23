export function createMysqlContactPointStore(pool){
 const keys=s=>[s.applicationId,s.workspaceId,s.contactId,s.pointId,s.kind];
 const stamp=v=>new Date(v).toISOString().slice(0,23).replace('T',' ');
 const fields="p.*, DATE_FORMAT(p.created_at,'%Y-%m-%dT%H:%i:%s.%fZ') AS created_iso, DATE_FORMAT(p.updated_at,'%Y-%m-%dT%H:%i:%s.%fZ') AS updated_iso";
 const row=r=>({pointId:r.point_id,contactId:r.contact_id,kind:r.kind,envelope:typeof r.envelope==='string'?JSON.parse(r.envelope):r.envelope,revision:Number(r.revision),verificationState:r.verification_state,createdAt:new Date(r.created_iso).toISOString(),updatedAt:new Date(r.updated_iso).toISOString()});
 async function get(db,s){
  const [rows]=await db.execute("SELECT "+fields+" FROM crm_contact_points p JOIN crm_contacts c USING(application_id,workspace_id,contact_id) WHERE p.application_id=? AND p.workspace_id=? AND p.contact_id=? AND p.point_id=? AND p.kind=? AND c.status='active'",keys(s));
  return rows.length===1?row(rows[0]):null;
 }
 async function mutate(s,action,work){
  const db=await pool.getConnection();let success=false;
  try{
   await db.beginTransaction();
   const [parent]=await db.execute("SELECT contact_id FROM crm_contacts WHERE application_id=? AND workspace_id=? AND contact_id=? AND status='active' FOR UPDATE",keys(s).slice(0,3));
   if(parent.length!==1)throw Error('Contact unavailable');
   const [result]=await work(db);
   if(result.affectedRows!==1)throw Error('Contact point conflict');
   const r=await get(db,s);if(!r)throw Error('Missing contact point');
   await db.execute("INSERT INTO crm_contact_point_audit(application_id,workspace_id,point_id,actor_id,action,revision,occurred_at) VALUES(?,?,?,?,?,?,UTC_TIMESTAMP(3))",[s.applicationId,s.workspaceId,s.pointId,s.actorId,action,r.revision]);
   await db.commit();success=true;return r;
  }catch(e){try{await db.rollback();}catch{}throw e;}finally{if(success)db.release();else db.destroy();}
 }
 return {
 insert(s,r){return mutate(s,'contactPoint.create',db=>db.execute("INSERT INTO crm_contact_points(application_id,workspace_id,contact_id,point_id,kind,envelope,verification_state,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,'unverified',1,?,?)",[...keys(s),JSON.stringify(r.envelope),stamp(r.createdAt),stamp(r.createdAt)]));},
 get(s){return get(pool,s);},
 update(s,revision,patch){return mutate(s,'contactPoint.update',db=>db.execute("UPDATE crm_contact_points SET envelope=?,verification_state='unverified',revision=revision+1,updated_at=? WHERE application_id=? AND workspace_id=? AND contact_id=? AND point_id=? AND kind=? AND revision=?",[JSON.stringify(patch.envelope),stamp(patch.updatedAt),...keys(s),revision]));}
 };
}
