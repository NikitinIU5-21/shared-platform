const id=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[^\x21-\x7e]/.test(v);
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function args(c){if(!c||!id(c.applicationId)||!hex(c.sourceTag)||!hex(c.targetTag)||c.sourceTag===c.targetTag)throw new TypeError('Invalid staging scope');return [c.applicationId,c.sourceTag,c.targetTag];}
export function createPostgresContactLookupStagingStore(pool){
  if(typeof pool?.connect!=='function')throw new TypeError('Expected PostgreSQL pool');
  async function tx(c,create,fn){
    const a=args(c),db=await pool.connect();try{
      await db.query('BEGIN');
      if(create)await db.query('INSERT INTO shared_auth_contact_lookup_campaigns(application_id,source_tag,target_tag) VALUES($1,$2,$3) ON CONFLICT(application_id) DO NOTHING',a);
      const m=(await db.query('SELECT source_tag,target_tag FROM shared_auth_contact_lookup_campaigns WHERE application_id=$1 FOR UPDATE',a.slice(0,1))).rows[0];
      if(m&&(m.source_tag!==c.sourceTag||m.target_tag!==c.targetTag))throw new Error('Contact lookup campaign mismatch');
      const out=await fn(db,a[0]);await db.query('COMMIT');return out;
    }catch(e){try{await db.query('ROLLBACK');}catch{}throw e;}finally{db.release();}
  }
  const join='FROM shared_auth_contacts c LEFT JOIN shared_auth_contact_lookup_shadow s USING(application_id,contact_id)';
  const valid='s.contact_id IS NOT NULL AND s.channel=c.channel AND s.source_digest=c.lookup_digest';
  return {
    async count(c){return tx(c,false,async(db,app)=>{
      const r=(await db.query(`SELECT count(*) AS total,count(*) FILTER (WHERE ${valid}) AS prepared ${join} WHERE c.application_id=$1`,[app])).rows[0];
      const total=Number(r.total),prepared=Number(r.prepared);return {total,prepared,remaining:total-prepared};
    });},
    async stageOne(c,transform){if(typeof transform!=='function')throw new TypeError('Invalid staging transform');return tx(c,true,async(db,app)=>{
      const r=(await db.query(`SELECT c.contact_id,c.subject_id,c.channel,c.lookup_digest,c.contact_envelope ${join} WHERE c.application_id=$1 AND NOT (${valid}) IS TRUE ORDER BY c.contact_id LIMIT 1 FOR UPDATE OF c`,[app])).rows[0];
      if(!r)return false;
      const digest=transform({contactId:r.contact_id,subjectId:r.subject_id,channel:r.channel,lookupDigest:r.lookup_digest,envelope:r.contact_envelope});
      if(!hex(digest))throw new Error('Invalid target digest');
      await db.query('INSERT INTO shared_auth_contact_lookup_shadow(application_id,contact_id,channel,source_digest,target_digest) VALUES($1,$2,$3,$4,$5) ON CONFLICT(application_id,contact_id) DO UPDATE SET channel=EXCLUDED.channel,source_digest=EXCLUDED.source_digest,target_digest=EXCLUDED.target_digest',[app,r.contact_id,r.channel,r.lookup_digest,digest]);return true;
    });}
  };
}
