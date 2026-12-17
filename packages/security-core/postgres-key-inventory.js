// Read-only metadata inventory, not authenticated evidence of key retirement.
const sources=[['profiles','shared_auth_profiles','profile_envelope'],['contacts','shared_auth_contacts','contact_envelope'],['notificationJobs','shared_notification_jobs','payload_envelope']];
const valid=(v,max)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
const sql=sources.map(([name,table,col])=>{
  const id=col+"->>'keyId'";
  const known="jsonb_typeof("+col+"->'keyId')='string' AND length("+id+") BETWEEN 1 AND 128 AND "+id+" !~ '[^!-~]'";
  return "SELECT '"+name+"' AS source, count(*)::text AS total, count(*) FILTER (WHERE ("+known+") IS TRUE AND ("+id+") COLLATE \"C\" = $2)::text AS matches, count(*) FILTER (WHERE ("+known+") IS NOT TRUE)::text AS unknown FROM "+table+" WHERE application_id=$1";
}).join(' UNION ALL ');
export function createPostgresKeyInventory({pool,authorize}={}){
  if(typeof pool?.query!=='function'||typeof authorize!=='function')throw new TypeError('Invalid inventory configuration');
  return async function inspect({applicationId,keyId,actor}={}){
    if(!valid(applicationId,256)||!valid(keyId,128))throw new TypeError('Invalid inventory scope');
    if(await authorize(Object.freeze({applicationId,keyId}),actor)!==true)throw new Error('Key inventory denied');
    const {rows}=await pool.query(sql,[applicationId,keyId]);
    const counts=sources.map(([source])=>{
      const row=rows.find(x=>x.source===source);
      if(!row||!['total','matches','unknown'].every(k=>typeof row[k]==='string'&&/^(0|[1-9][0-9]*)$/.test(row[k]))||BigInt(row.matches)+BigInt(row.unknown)>BigInt(row.total))throw new Error('Invalid inventory result');
      return {source,total:row.total,matches:row.matches,unknown:row.unknown};
    });
    return {coverage:'partial',authenticated:false,counts};
  };
}
