export function createMysqlPipelineStore(pool){
 async function tx(work){const db=await pool.getConnection();let discard=false;try{await db.query('BEGIN');const result=await work(db);await db.query('COMMIT');return result}catch(e){discard=true;try{await db.query('ROLLBACK')}catch{}throw e}finally{discard?db.destroy():db.release()}}
 const scope=s=>[s.applicationId,s.workspaceId];
 async function contact(db,s,contactId){const r=await db.query("SELECT contact_id FROM crm_contacts WHERE application_id=? AND workspace_id=? AND contact_id=? AND status='active' FOR UPDATE",[...scope(s),contactId]);if(r[0].length!==1)throw Error('CRM active contact required')}
 async function stage(db,s,pipelineId,stageId,initial){const r=await db.query('SELECT st.outcome FROM crm_pipeline_stages st JOIN crm_pipelines p USING(application_id,workspace_id,pipeline_id) WHERE st.application_id=? AND st.workspace_id=? AND st.pipeline_id=? AND st.stage_id=? AND st.active=true AND p.active=true FOR UPDATE',[...scope(s),pipelineId,stageId]);if(r[0].length!==1||(initial&&r[0][0].outcome!=='open'))throw Error('CRM active eligible stage required')}
 async function audit(db,s,pipelineId,previous,revision){await db.query('INSERT INTO crm_deal_audit(application_id,workspace_id,deal_id,pipeline_id,actor_id,previous_stage_id,stage_id,action,revision,occurred_at) VALUES(?,?,?,?,?,?,?,?,?,UTC_TIMESTAMP(3))',[...scope(s),s.dealId,pipelineId,s.actorId,previous,s.stageId,s.action,revision])}
 return {
 createPipeline:s=>tx(async db=>{
 await db.query('INSERT INTO crm_pipelines(application_id,workspace_id,pipeline_id,title,active,revision) VALUES(?,?,?,?,true,1)',[...scope(s),s.pipelineId,s.title]);
 for(const st of s.stages)await db.query('INSERT INTO crm_pipeline_stages(application_id,workspace_id,pipeline_id,stage_id,title,position,outcome,active) VALUES(?,?,?,?,?,?,?,true)',[...scope(s),s.pipelineId,st.stageId,st.title,st.position,st.outcome]);
 await db.query("INSERT INTO crm_pipeline_audit(application_id,workspace_id,pipeline_id,actor_id,action,revision,occurred_at) VALUES(?,?,?,?,'pipeline.create',1,UTC_TIMESTAMP(3))",[...scope(s),s.pipelineId,s.actorId]);
 return {pipelineId:s.pipelineId,title:s.title,stages:s.stages,revision:1};
 }),
 updatePipeline:s=>tx(async db=>{
 const ids=[...scope(s),s.pipelineId];
 const [p]=await db.query('SELECT revision FROM crm_pipelines WHERE application_id=? AND workspace_id=? AND pipeline_id=? FOR UPDATE',ids);
 if(p.length!==1||Number(p[0].revision)!==s.expectedRevision)throw Error('CRM pipeline revision conflict');
 const [old]=await db.query('SELECT stage_id,outcome FROM crm_pipeline_stages WHERE application_id=? AND workspace_id=? AND pipeline_id=? FOR UPDATE',ids);
 const existing=new Map(old.map(r=>[r.stage_id,r.outcome]));
 for(const [stageId,outcome] of existing){
  const next=s.stages.find(st=>st.stageId===stageId);
  if(!next||next.outcome!==outcome)throw Error('CRM existing stages must be retained with original outcome');
 }
 for(const st of s.stages){
  if(existing.has(st.stageId))await db.query('UPDATE crm_pipeline_stages SET title=?,position=?,active=? WHERE application_id=? AND workspace_id=? AND pipeline_id=? AND stage_id=?',[st.title,st.position,st.active,...ids,st.stageId]);
  else await db.query('INSERT INTO crm_pipeline_stages(application_id,workspace_id,pipeline_id,stage_id,title,position,outcome,active) VALUES(?,?,?,?,?,?,?,?)',[...ids,st.stageId,st.title,st.position,st.outcome,st.active]);
 }
 const revision=s.expectedRevision+1;
 await db.query('UPDATE crm_pipelines SET title=?,active=?,revision=? WHERE application_id=? AND workspace_id=? AND pipeline_id=?',[s.title,s.active,revision,...ids]);
 await db.query("INSERT INTO crm_pipeline_audit(application_id,workspace_id,pipeline_id,actor_id,action,revision,occurred_at) VALUES(?,?,?,?,'pipeline.update',?,UTC_TIMESTAMP(3))",[...ids,s.actorId,revision]);
 return {pipelineId:s.pipelineId,title:s.title,active:s.active,stages:s.stages,revision};
 }),
 createDeal:s=>tx(async db=>{
 await contact(db,s,s.contactId);await stage(db,s,s.pipelineId,s.stageId,true);
 await db.query('INSERT INTO crm_deals(application_id,workspace_id,deal_id,contact_id,pipeline_id,stage_id,revision,updated_at) VALUES(?,?,?,?,?,?,1,UTC_TIMESTAMP(3))',[...scope(s),s.dealId,s.contactId,s.pipelineId,s.stageId]);
 await audit(db,s,s.pipelineId,null,1);
 return {dealId:s.dealId,contactId:s.contactId,pipelineId:s.pipelineId,stageId:s.stageId,revision:1};
 }),
 moveDeal:s=>tx(async db=>{
 const r=await db.query('SELECT contact_id,pipeline_id,stage_id,revision FROM crm_deals WHERE application_id=? AND workspace_id=? AND deal_id=? FOR UPDATE',[...scope(s),s.dealId]);
 const d=r[0][0];if(!d||Number(d.revision)!==s.expectedRevision)throw Error('CRM deal revision conflict');
 await contact(db,s,d.contact_id);await stage(db,s,d.pipeline_id,s.stageId,false);
 if(d.stage_id===s.stageId)throw Error('CRM stage unchanged');
 const next=s.expectedRevision+1;
 await db.query('UPDATE crm_deals SET stage_id=?,revision=?,updated_at=UTC_TIMESTAMP(3) WHERE application_id=? AND workspace_id=? AND deal_id=?',[s.stageId,next,...scope(s),s.dealId]);
 await audit(db,s,d.pipeline_id,d.stage_id,next);
 return {dealId:s.dealId,contactId:d.contact_id,pipelineId:d.pipeline_id,stageId:s.stageId,revision:next};
 })
 };
}
