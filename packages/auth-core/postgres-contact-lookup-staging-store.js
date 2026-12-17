const id=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[^\x21-\x7e]/.test(v);
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function args(c){if(!c||!id(c.applicationId)||!hex(c.sourceTag)||!hex(c.targetTag)||c.sourceTag===c.targetTag)throw new TypeError('Invalid staging scope');return [c.applicationId,c.sourceTag,c.targetTag];}
export function createPostgresContactLookupStagingStore(pool){
  if(typeof pool?.connect!=='function')throw new TypeError('Expected PostgreSQL pool');
  async function tx(c,create,fn,restart=false){
    const a=args(c),db=await pool.connect();try{
      await db.query('BEGIN');
      if(create)await db.query('INSERT INTO shared_auth_contact_lookup_campaigns(application_id,source_tag,target_tag) VALUES($1,$2,$3) ON CONFLICT(application_id) DO NOTHING',a);
      const m=(await db.query('SELECT source_tag,target_tag,active_index,consolidation_state,consolidation_total,consolidation_moved FROM shared_auth_contact_lookup_campaigns WHERE application_id=$1 FOR UPDATE',a.slice(0,1))).rows[0];
      if(!restart&&m&&(m.source_tag!==c.sourceTag||m.target_tag!==c.targetTag))throw new Error('Contact lookup campaign mismatch');
      const out=await fn(db,a[0],m);await db.query('COMMIT');return out;
    }catch(e){try{await db.query('ROLLBACK');}catch{}throw e;}finally{db.release();}
  }
  const join='FROM shared_auth_contacts c LEFT JOIN shared_auth_contact_lookup_shadow s USING(application_id,contact_id)';
  const valid='s.contact_id IS NOT NULL AND s.channel=c.channel AND s.source_digest=c.lookup_digest';
  return {
    async restartCampaign(c){
      return tx(c,false,async(db,app,m)=>{
        if(!m||m.consolidation_state!=='done'||m.active_index!=='target'||m.target_tag!==c.sourceTag||m.source_tag===c.targetTag||m.consolidation_moved!==m.consolidation_total)throw new Error('Contact campaign restart mismatch');
        if((await db.query('SELECT 1 FROM shared_auth_contact_lookup_shadow WHERE application_id=$1 LIMIT 1',[app])).rowCount)throw new Error('Contact campaign shadow not empty');
        await db.query("UPDATE shared_auth_contact_lookup_campaigns SET source_tag=$2,target_tag=$3,active_index='source',consolidation_state='none',consolidation_total=0,consolidation_moved=0,require_key_tag=true WHERE application_id=$1",[app,c.sourceTag,c.targetTag]);
        return {activeIndex:'source',state:'none'};
      },true);
    },
    async count(c){return tx(c,false,async(db,app)=>{
      const r=(await db.query(`SELECT count(*) AS total,count(*) FILTER (WHERE ${valid}) AS prepared ${join} WHERE c.application_id=$1`,[app])).rows[0];
      const total=Number(r.total),prepared=Number(r.prepared);return {total,prepared,remaining:total-prepared};
    });},
    async onlineStatus(c){
      return tx(c,false,async(db,app,m)=>({activeIndex:m?.active_index??null}));
    },
    async consolidationStatus(c){
      return tx(c,false,async(db,app,m)=>({state:m?.consolidation_state??null,total:Number(m?.consolidation_total??0),moved:Number(m?.consolidation_moved??0)}));
    },
    async beginConsolidation(c){
      return tx(c,false,async(db,app,m)=>{
        if(!m||m.active_index!=='target'||m.consolidation_state!=='none')throw new Error('Contact consolidation state mismatch');
        const row=(await db.query(`SELECT count(*) AS total,count(*) FILTER (WHERE ${valid}) AS prepared ${join} WHERE c.application_id=$1`,[app])).rows[0];
        if(row.total!==row.prepared)throw new Error('Contact lookup staging incomplete');
        const total=Number(row.total);if(!Number.isSafeInteger(total))throw new Error('Invalid contact count');
        await db.query("UPDATE shared_auth_contact_lookup_campaigns SET consolidation_state='running',consolidation_total=$2,consolidation_moved=0 WHERE application_id=$1",[app,total]);
        return {state:'running',total,moved:0};
      });
    },
    async consolidateOne(c,transform){
      if(typeof transform!=='function')throw new TypeError('Invalid consolidation transform');
      return tx(c,false,async(db,app,m)=>{
        if(m?.consolidation_state!=='running')throw new Error('Contact consolidation state mismatch');
        const r=(await db.query("SELECT c.contact_id,c.subject_id,c.channel,c.lookup_digest,c.contact_envelope,s.source_digest,s.target_digest,s.channel AS shadow_channel FROM shared_auth_contacts c JOIN shared_auth_contact_lookup_shadow s USING(application_id,contact_id) WHERE c.application_id=$1 ORDER BY c.contact_id LIMIT 1 FOR UPDATE OF c,s",[app])).rows[0];
        if(!r)return false;
        if(!hex(r.target_digest)||r.lookup_digest!==r.source_digest||r.channel!==r.shadow_channel||transform({contactId:r.contact_id,subjectId:r.subject_id,channel:r.channel,lookupDigest:r.lookup_digest,envelope:r.contact_envelope})!==r.target_digest)throw new Error('Contact consolidation digest mismatch');
        if((await db.query('UPDATE shared_auth_contacts SET lookup_digest=$3 WHERE application_id=$1 AND contact_id=$2',[app,r.contact_id,r.target_digest])).rowCount!==1)throw new Error('Contact consolidation write failed');
        if((await db.query('DELETE FROM shared_auth_contact_lookup_shadow WHERE application_id=$1 AND contact_id=$2',[app,r.contact_id])).rowCount!==1)throw new Error('Contact consolidation shadow missing');
        await db.query('UPDATE shared_auth_contact_lookup_campaigns SET consolidation_moved=consolidation_moved+1 WHERE application_id=$1',[app]);return true;
      });
    },
    async finishConsolidation(c){
      return tx(c,false,async(db,app,m)=>{
        if(m?.consolidation_state!=='running'||m.consolidation_moved!==m.consolidation_total)throw new Error('Contact consolidation incomplete');
        const total=(await db.query('SELECT count(*) AS n FROM shared_auth_contacts WHERE application_id=$1',[app])).rows[0].n;
        if(total!==m.consolidation_total||(await db.query('SELECT 1 FROM shared_auth_contact_lookup_shadow WHERE application_id=$1 LIMIT 1',[app])).rowCount)throw new Error('Contact consolidation incomplete');
        await db.query("UPDATE shared_auth_contact_lookup_campaigns SET consolidation_state='done' WHERE application_id=$1",[app]);
        return {state:'done',total:Number(total),moved:Number(total)};
      });
    },
    async activateIndex(c){
      if(!['source','target'].includes(c.expectedActiveIndex)||!['source','target'].includes(c.activeIndex)||c.activeIndex===c.expectedActiveIndex)throw new TypeError('Invalid online cutover');
      return tx(c,false,async(db,app,m)=>{
        if(!m||m.consolidation_state!=='none'||m.active_index!==c.expectedActiveIndex)throw new Error('Contact active index changed');
        if(c.activeIndex==='target'){
          const row=(await db.query(`SELECT count(*) AS total,count(*) FILTER (WHERE ${valid}) AS prepared ${join} WHERE c.application_id=$1`,[app])).rows[0];
          if(row.total!==row.prepared)throw new Error('Contact lookup staging incomplete');
        }
        await db.query('UPDATE shared_auth_contact_lookup_campaigns SET active_index=$2 WHERE application_id=$1',[app,c.activeIndex]);
        return {activeIndex:c.activeIndex};
      });
    },
    async switchIndex(c,transform){
      if(!Number.isInteger(c.expectedCount)||c.expectedCount<0||c.expectedCount>500||typeof transform!=='function')throw new TypeError('Invalid contact lookup cutover');
      return tx(c,false,async(db,app,campaign)=>{
        if(!campaign)throw new Error('Contact lookup campaign missing');
        if(campaign.consolidation_state!=='none'||campaign.active_index!=='source')throw new Error('Online target index active');
        // Lock all existing contacts; the host must also prevent new inserts and runtime reads during maintenance.
        const rows=(await db.query(`SELECT c.contact_id,c.subject_id,c.channel,c.lookup_digest,s.source_digest,s.target_digest,s.channel AS shadow_channel ${join} WHERE c.application_id=$1 ORDER BY c.contact_id LIMIT 501 FOR UPDATE OF c`,[app])).rows;
        if(rows.length!==c.expectedCount)throw new Error('Contact lookup cutover count mismatch');
        for(const r of rows){
          if(!hex(r.target_digest)||r.source_digest!==r.lookup_digest||r.shadow_channel!==r.channel)throw new Error('Contact lookup staging incomplete');
          const e=(await db.query('SELECT contact_envelope FROM shared_auth_contacts WHERE application_id=$1 AND contact_id=$2',[app,r.contact_id])).rows[0];
          if(transform({contactId:r.contact_id,subjectId:r.subject_id,channel:r.channel,lookupDigest:r.lookup_digest,envelope:e.contact_envelope})!==r.target_digest)throw new Error('Contact lookup target digest mismatch');
        }
        // Replace reverse-index rows, avoiding transient collisions in its uniqueness constraint.
        await db.query('DELETE FROM shared_auth_contact_lookup_shadow WHERE application_id=$1',[app]);
        for(const r of rows){
          if((await db.query('UPDATE shared_auth_contacts SET lookup_digest=$3 WHERE application_id=$1 AND contact_id=$2 AND lookup_digest=$4',[app,r.contact_id,r.target_digest,r.lookup_digest])).rowCount!==1)throw new Error('Contact lookup cutover write failed');
          await db.query('INSERT INTO shared_auth_contact_lookup_shadow(application_id,contact_id,channel,source_digest,target_digest) VALUES($1,$2,$3,$4,$5)',[app,r.contact_id,r.channel,r.target_digest,r.lookup_digest]);
        }
        const check=(await db.query(`SELECT count(*) AS total,count(*) FILTER (WHERE ${valid}) AS prepared ${join} WHERE c.application_id=$1`,[app])).rows[0];
        if(Number(check.total)!==c.expectedCount||Number(check.prepared)!==c.expectedCount)throw new Error('Contact lookup changed during cutover');
        await db.query('UPDATE shared_auth_contact_lookup_campaigns SET source_tag=$2,target_tag=$3 WHERE application_id=$1',[app,c.targetTag,c.sourceTag]);
        return {switched:rows.length};
      });
    },
    async stageOne(c,transform){if(typeof transform!=='function')throw new TypeError('Invalid staging transform');return tx(c,true,async(db,app,m)=>{
      if(m?.consolidation_state!=='none'||m?.active_index!=='source')throw new Error('Online target index active');
      const r=(await db.query(`SELECT c.contact_id,c.subject_id,c.channel,c.lookup_digest,c.contact_envelope ${join} WHERE c.application_id=$1 AND NOT (${valid}) IS TRUE ORDER BY c.contact_id LIMIT 1 FOR UPDATE OF c`,[app])).rows[0];
      if(!r)return false;
      const digest=transform({contactId:r.contact_id,subjectId:r.subject_id,channel:r.channel,lookupDigest:r.lookup_digest,envelope:r.contact_envelope});
      if(!hex(digest))throw new Error('Invalid target digest');
      await db.query('INSERT INTO shared_auth_contact_lookup_shadow(application_id,contact_id,channel,source_digest,target_digest) VALUES($1,$2,$3,$4,$5) ON CONFLICT(application_id,contact_id) DO UPDATE SET channel=EXCLUDED.channel,source_digest=EXCLUDED.source_digest,target_digest=EXCLUDED.target_digest',[app,r.contact_id,r.channel,r.lookup_digest,digest]);return true;
    });}
  };
}
