const specs=Object.freeze({
  sessions:['shared_auth_sessions','digest','expires_at',false],
  password_resets:['shared_auth_password_resets','digest','expires_at',false],
  invitations:['shared_auth_invitations','digest','expires_at',false],
  notification_history:['shared_notification_jobs','job_id','updated_at_ms',true]
});
export function createPostgresRetentionStore(pool){
  if(typeof pool?.query!=='function')throw new TypeError('Expected PostgreSQL pool');
  return {async prune(c){
    if(!c||typeof c.applicationId!=='string'||c.applicationId.length<1||c.applicationId.length>256||/[^\x21-\x7e]/.test(c.applicationId)||!Object.hasOwn(specs,c.kind)||!Number.isInteger(c.days)||c.days<0||c.days>36500||(c.kind==='notification_history'&&c.days<1)||!Number.isInteger(c.limit)||c.limit<1||c.limit>1000)throw new TypeError('Invalid retention scope');
    const [table,key,age,ms]=specs[c.kind], unit=ms?1000:1, terminal=ms?" AND status IN ('sent','failed') AND NOT EXISTS (SELECT 1 FROM shared_notification_holds h WHERE h.application_id=shared_notification_jobs.application_id AND h.job_id=shared_notification_jobs.job_id)":"";
    const r=await pool.query(`WITH doomed AS (SELECT ${key} FROM ${table} WHERE application_id=$1 AND ${age}<floor(extract(epoch from statement_timestamp())*${unit})::bigint-$2::bigint${terminal} ORDER BY ${age},${key} LIMIT $3 FOR UPDATE SKIP LOCKED)
      DELETE FROM ${table} t USING doomed d WHERE t.application_id=$1 AND t.${key}=d.${key}`,[c.applicationId,c.days*86400*unit,c.limit]);
    return r.rowCount;
  }};
}
