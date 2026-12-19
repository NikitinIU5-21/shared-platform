import {createHash} from 'node:crypto';
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=(v,n)=>typeof v==='string'&&v.length>0&&v.length<=n&&/^[!-~]+$/.test(v);
const events=new Set(['started','blocked','failed','staged','completed']);
export function createPostgresBackupDisasterAudit({pool,authorize}={}){
 if(typeof pool?.query!=='function'||typeof authorize!=='function')throw Error('Invalid disaster audit configuration');
 return async function record(input={}){
  const {applicationId,environment,backupId,attemptId,outcome,actor,actorRef=null}=input;
  if(!id(applicationId,256)||!id(environment,128)||!hex(backupId)||!hex(attemptId)||!events.has(outcome)||(actorRef!==null&&!hex(actorRef)))throw Error('Invalid disaster audit event');
  const scope={applicationId,environment,backupId,attemptId,outcome,actor};
  if(await authorize({...scope,action:'backup_disaster_audit_append'})!==true)throw Error('Disaster audit denied');
  const eventType='disaster-'+outcome;
  const eventId=createHash('sha256').update(JSON.stringify(['disaster-v1',applicationId,environment,backupId,attemptId,outcome])).digest('hex');
  const params=[applicationId,environment,eventId,eventType,backupId,actorRef];
  const inserted=await pool.query('INSERT INTO shared_backup_control_audit(application_id,environment,event_id,event_type,subject_id,actor_ref) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT (application_id,environment,event_id) DO NOTHING',params);
  if(inserted.rowCount===1)return {eventId,status:'recorded'};
  const found=await pool.query('SELECT event_type,subject_id,actor_ref FROM shared_backup_control_audit WHERE application_id=$1 AND environment=$2 AND event_id=$3',params.slice(0,3));
  const row=found.rows[0];
  if(found.rowCount!==1||row.event_type!==eventType||row.subject_id!==backupId||row.actor_ref!==actorRef)throw Error('Disaster audit conflict');
  return {eventId,status:'existing'};
 };
}
