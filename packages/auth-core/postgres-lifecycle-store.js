const id=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[^\x21-\x7e]/.test(v);
const rid=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function args(c,withRequest=false){
  if(!c||!id(c.applicationId)||!id(c.subjectId)||(withRequest&&!rid(c.requestId)))throw new TypeError('Invalid lifecycle scope');
  return [c.applicationId,c.subjectId];
}
function request(r){return r?{requestId:r.request_id,requestedAt:Number(r.requested_at),accountStatus:r.status}:null;}
export function createPostgresAccountLifecycleStore(pool){
  if(!pool||typeof pool.connect!=='function')throw new TypeError('Expected PostgreSQL pool');
  async function tx(fn,readOnly=false){
    const db=await pool.connect();try{
      await db.query(readOnly?'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY':'BEGIN');
      const v=await fn(db);await db.query('COMMIT');return v;
    }catch(e){try{await db.query('ROLLBACK');}catch{}throw e;}finally{db.release();}
  }
  async function exportSnapshot(c,personal){
      const a=args(c);
      return tx(async db=>{
        const row=(await db.query('SELECT subject_id,login,display_name,status,created_at,updated_at FROM shared_auth_accounts WHERE application_id=$1 AND subject_id=$2',a)).rows[0];
        if(!row)return null;
        const providers=(await db.query('SELECT provider,created_at FROM shared_auth_external_identities WHERE application_id=$1 AND subject_id=$2 ORDER BY provider',a)).rows;
        const contacts=(await db.query('SELECT channel,is_primary,verified_at,created_at,updated_at'+(personal?',contact_id,contact_envelope':'')+' FROM shared_auth_contacts WHERE application_id=$1 AND subject_id=$2 ORDER BY channel,contact_id LIMIT 10001',a)).rows;
        if(contacts.length>10000)throw new Error('Account export limit exceeded');
        const profile=personal?(await db.query('SELECT schema_version,profile_envelope FROM shared_auth_profiles WHERE application_id=$1 AND subject_id=$2',a)).rows[0]:null;
        const consents=(await db.query('SELECT purpose,document_version,accepted_at,withdrawn_at FROM shared_auth_consents WHERE application_id=$1 AND subject_id=$2 ORDER BY purpose,document_version',a)).rows;
        const n=v=>v===null?null:Number(v);
        return {schemaVersion:1,scope:'auth_metadata',...(personal?{profileRecord:profile?{schemaVersion:profile.schema_version,envelope:profile.profile_envelope}:null}:{}),account:{subjectId:row.subject_id,login:row.login,displayName:row.display_name,status:row.status,createdAt:n(row.created_at),updatedAt:n(row.updated_at)},providers:providers.map(x=>({provider:x.provider,createdAt:n(x.created_at)})),contacts:contacts.map(x=>({channel:x.channel,isPrimary:x.is_primary,verifiedAt:n(x.verified_at),createdAt:n(x.created_at),updatedAt:n(x.updated_at),...(personal?{contactId:x.contact_id,envelope:x.contact_envelope}:{})})),consents:consents.map(x=>({purpose:x.purpose,documentVersion:x.document_version,acceptedAt:n(x.accepted_at),withdrawnAt:n(x.withdrawn_at)}))};
      },true);
  }
  return {
    async exportMetadata(c){return exportSnapshot(c,false);},
    async exportPersonalSnapshot(c){return exportSnapshot(c,true);},
    async freeze(c){
      const a=args(c,true);
      return tx(async db=>{
        const row=(await db.query('SELECT status FROM shared_auth_accounts WHERE application_id=$1 AND subject_id=$2 FOR UPDATE',a)).rows[0];
        if(!row)return null;
        await db.query("UPDATE shared_auth_accounts SET status='disabled',updated_at=GREATEST(updated_at,floor(extract(epoch from clock_timestamp()))::bigint) WHERE application_id=$1 AND subject_id=$2",a);
        await db.query('DELETE FROM shared_auth_sessions WHERE application_id=$1 AND subject_id=$2',a);
        await db.query('DELETE FROM shared_auth_password_resets WHERE application_id=$1 AND subject_id=$2',a);
        await db.query('INSERT INTO shared_auth_deletion_requests(application_id,subject_id,request_id,requested_at) VALUES($1,$2,$3,floor(extract(epoch from clock_timestamp()))::bigint) ON CONFLICT(application_id,subject_id) DO NOTHING',[...a,c.requestId]);
        return request((await db.query("SELECT request_id,requested_at,'disabled' AS status FROM shared_auth_deletion_requests WHERE application_id=$1 AND subject_id=$2",a)).rows[0]);
      });
    },
    async getRequest(c){
      const a=args(c);
      return request((await pool.query('SELECT d.request_id,d.requested_at,a.status FROM shared_auth_deletion_requests d JOIN shared_auth_accounts a USING(application_id,subject_id) WHERE d.application_id=$1 AND d.subject_id=$2',a)).rows[0]);
    },
    async erase(c){
      const a=args(c,true);
      return tx(async db=>{
        const row=(await db.query('SELECT status FROM shared_auth_accounts WHERE application_id=$1 AND subject_id=$2 FOR UPDATE',a)).rows[0];
        if(row?.status!=='disabled')return false;
        const d=(await db.query('SELECT request_id FROM shared_auth_deletion_requests WHERE application_id=$1 AND subject_id=$2',a)).rows[0];
        if(d?.request_id!==c.requestId)return false;
        if((await db.query('SELECT 1 FROM shared_auth_preservation_holds WHERE application_id=$1 AND subject_id=$2 LIMIT 1',a)).rowCount)return false;
        const progress=(await db.query('SELECT step_index,step_count FROM shared_auth_deletion_progress WHERE application_id=$1 AND subject_id=$2 AND request_id=$3 FOR UPDATE',[...a,c.requestId])).rows[0];
        if(progress&&progress.step_index!==progress.step_count)return false;
        await db.query('DELETE FROM shared_auth_sessions WHERE application_id=$1 AND subject_id=$2',a);
        return (await db.query('DELETE FROM shared_auth_accounts WHERE application_id=$1 AND subject_id=$2',a)).rowCount===1;
      });
    }
  };
}
