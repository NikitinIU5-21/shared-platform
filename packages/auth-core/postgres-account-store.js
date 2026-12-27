const safeTime = value => {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 0) throw new TypeError('Invalid DB timestamp');
  return n;
};
export function createPostgresAccountStore(pool) {
  if (!pool || typeof pool.connect !== 'function') throw new TypeError('Expected PostgreSQL Pool');
  async function transaction(fn) {
    const db = await pool.connect();
    try { await db.query('BEGIN'); const result = await fn(db); await db.query('COMMIT'); return result; }
    catch (error) { try { await db.query('ROLLBACK'); } catch {} throw error; }
    finally { db.release(); }
  }
  async function legacyLookupLock(db,applicationId,keyTag){
    const m=(await db.query('SELECT active_index,consolidation_state,target_tag,source_tag,require_key_tag FROM shared_auth_contact_lookup_campaigns WHERE application_id=$1 FOR SHARE',[applicationId])).rows[0];
    if(m?.consolidation_state==='running')throw new Error('Contact lookup maintenance active');
    if(m?.consolidation_state==='done'){
      if(keyTag!==m.target_tag)throw new Error('Contact lookup key mismatch');
      return;
    }
    if(m&&m.active_index!=='source')throw new Error('Dual contact lookup required');
    if(m?.require_key_tag===true&&keyTag!==m.source_tag)throw new Error('Contact lookup key mismatch');
  }
  async function transitionLock(db,c){
    const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
    if(!hex(c.sourceTag)||!hex(c.targetTag)||c.sourceTag===c.targetTag||!hex(c.lookupDigest)||!hex(c.targetDigest))throw new TypeError('Invalid contact lookup transition');
    const m=(await db.query('SELECT source_tag,target_tag,active_index,consolidation_state FROM shared_auth_contact_lookup_campaigns WHERE application_id=$1 FOR SHARE',[c.applicationId])).rows[0];
    if(!m||m.source_tag!==c.sourceTag||m.target_tag!==c.targetTag)throw new Error('Contact lookup campaign mismatch');
    if(m.consolidation_state!=='none')throw new Error('Contact lookup transition unavailable');
    if(!['source','target'].includes(m.active_index))throw new Error('Invalid active contact index');
    return m.active_index;
  }
  return {
    async create(record, {invitationDigest = null} = {}) {
      try {
        return await transaction(async db => {
          const now = safeTime((await db.query("SELECT floor(extract(epoch from clock_timestamp()))::bigint AS now")).rows[0].now);
          if (invitationDigest !== null) {
            const invitation = await db.query(
              "SELECT digest FROM shared_auth_invitations WHERE application_id=$1 AND digest=$2 AND consumed_at IS NULL AND expires_at>$3 FOR UPDATE",
              [record.applicationId, invitationDigest, now]);
            if (!invitation.rowCount) return false;
          }
          await db.query(
            "INSERT INTO shared_auth_accounts (application_id,subject_id,login,display_name,password_hash,status,created_at,updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$7)",
            [record.applicationId,record.subjectId,record.login,record.displayName,record.passwordHash,record.status,now]);
          if (invitationDigest !== null) {
            const used = await db.query(
              "UPDATE shared_auth_invitations SET consumed_at=$3 WHERE application_id=$1 AND digest=$2 AND consumed_at IS NULL AND expires_at>$3",
              [record.applicationId,invitationDigest,now]);
            if (used.rowCount !== 1) throw new Error('Invitation consumption race');
          }
          return true;
        });
      } catch (error) { if (error.code === '23505') return false; throw error; }
    },
    // Caller owns the transaction and must roll back on false or error.
    // Only trusted server-side proof finalizers may call this method.
    async insertVerifiedRegistration(db, record, contact) {
      if(!db || typeof db.query!=='function' || record.status!=='pending' ||
        record.applicationId!==contact.applicationId || record.subjectId!==contact.subjectId ||
        !['email','phone'].includes(contact.channel)) throw new TypeError('Invalid verified registration');
      if(contact.lookupTransition) throw new Error('Registration unavailable during lookup transition');
      await legacyLookupLock(db,record.applicationId,contact.lookupKeyTag);
      const now=safeTime((await db.query("SELECT floor(extract(epoch from clock_timestamp()))::bigint AS now")).rows[0].now);
      const account=await db.query("INSERT INTO shared_auth_accounts (application_id,subject_id,login,display_name,password_hash,status,created_at,updated_at) VALUES ($1,$2,$3,$4,$5,'active',$6,$6) ON CONFLICT DO NOTHING",[record.applicationId,record.subjectId,record.login,record.displayName,record.passwordHash,now]);
      if(account.rowCount!==1)return false;
      const saved=await db.query("INSERT INTO shared_auth_contacts (application_id,contact_id,subject_id,channel,lookup_digest,contact_envelope,is_primary,verified_at,created_at,updated_at) VALUES ($1,$2,$3,$4,$5,$6,true,$7,$7,$7) ON CONFLICT DO NOTHING",[record.applicationId,contact.contactId,record.subjectId,contact.channel,contact.lookupDigest,contact.envelope,now]);
      return saved.rowCount===1;
    },
    async findByLogin(applicationId, login) {
      const db = await pool.connect();
      try {
        const r = await db.query(
          "SELECT application_id,subject_id,login,display_name,password_hash,status FROM shared_auth_accounts WHERE application_id=$1 AND login=$2",
          [applicationId,login]);
        const x = r.rows[0];
        return x ? {applicationId:x.application_id,subjectId:x.subject_id,login:x.login,displayName:x.display_name,passwordHash:x.password_hash,status:x.status} : null;
      } finally { db.release(); }
    },
    async activatePending(applicationId, subjectId) {
      const db = await pool.connect();
      try {
        const r = await db.query(
          "UPDATE shared_auth_accounts SET status='active',updated_at=floor(extract(epoch from clock_timestamp()))::bigint WHERE application_id=$1 AND subject_id=$2 AND status='pending'",
          [applicationId,subjectId]);
        return r.rowCount === 1;
      } finally { db.release(); }
    },
    async commitSessionIfCurrent(snapshot, session) {
      return transaction(async db => {
        const r = await db.query(
          "SELECT login,password_hash,status FROM shared_auth_accounts WHERE application_id=$1 AND subject_id=$2 FOR UPDATE",
          [snapshot.applicationId,snapshot.subjectId]);
        const a = r.rows[0];
        if (!a || a.status !== 'active' || a.login !== snapshot.login || a.password_hash !== snapshot.passwordHash) return false;
        await db.query(
          "INSERT INTO shared_auth_sessions (application_id,digest,subject_id,created_at,expires_at) VALUES ($1,$2,$3,$4,$5)",
          [session.applicationId,session.digest,session.subjectId,session.createdAt,session.expiresAt]);
        return true;
      });
    },
    async replaceReset(record) {
      return transaction(async db => {
        const a = await db.query(
          "SELECT status FROM shared_auth_accounts WHERE application_id=$1 AND subject_id=$2 FOR UPDATE",
          [record.applicationId,record.subjectId]);
        if (a.rows[0]?.status !== 'active') return false;
        await db.query("DELETE FROM shared_auth_password_resets WHERE application_id=$1 AND subject_id=$2",
          [record.applicationId,record.subjectId]);
        await db.query(
          "INSERT INTO shared_auth_password_resets (application_id,digest,subject_id,created_at,expires_at) VALUES ($1,$2,$3,$4,$5)",
          [record.applicationId,record.digest,record.subjectId,record.createdAt,record.expiresAt]);
        return true;
      });
    },
    async findReset(applicationId, digest) {
      const db = await pool.connect();
      try {
        const r = await db.query(
          "SELECT r.application_id,r.digest,r.subject_id,r.created_at,r.expires_at FROM shared_auth_password_resets r JOIN shared_auth_accounts a USING(application_id,subject_id) WHERE r.application_id=$1 AND r.digest=$2 AND a.status='active'",
          [applicationId,digest]);
        const x = r.rows[0];
        return x ? {applicationId:x.application_id,digest:x.digest,subjectId:x.subject_id,createdAt:safeTime(x.created_at),expiresAt:safeTime(x.expires_at)} : null;
      } finally { db.release(); }
    },
    async consumeAndReset(command) {
      return transaction(async db => {
        const r = await db.query(
          "SELECT a.status,r.expires_at FROM shared_auth_accounts a JOIN shared_auth_password_resets r USING(application_id,subject_id) WHERE a.application_id=$1 AND a.subject_id=$2 AND r.digest=$3 FOR UPDATE OF a,r",
          [command.applicationId,command.subjectId,command.digest]);
        const row = r.rows[0];
        if (!row || row.status !== 'active') return false;
        const now = safeTime((await db.query("SELECT floor(extract(epoch from clock_timestamp()))::bigint AS now")).rows[0].now);
        if (safeTime(row.expires_at) <= now) return false;
        await db.query(
          "UPDATE shared_auth_accounts SET password_hash=$3,updated_at=$4 WHERE application_id=$1 AND subject_id=$2 AND status='active'",
          [command.applicationId,command.subjectId,command.passwordHash,now]);
        await db.query("DELETE FROM shared_auth_password_resets WHERE application_id=$1 AND subject_id=$2",
          [command.applicationId,command.subjectId]);
        await db.query("DELETE FROM shared_auth_sessions WHERE application_id=$1 AND subject_id=$2",
          [command.applicationId,command.subjectId]);
        return true;
      });
    },
    async find(applicationId, provider, providerSubject) {
      const db = await pool.connect();
      try {
        const r = await db.query(
          "SELECT i.application_id,i.provider,i.provider_subject,i.subject_id,a.status AS account_status FROM shared_auth_external_identities i JOIN shared_auth_accounts a USING(application_id,subject_id) WHERE i.application_id=$1 AND i.provider=$2 AND i.provider_subject=$3",
          [applicationId,provider,providerSubject]);
        const x = r.rows[0];
        return x ? {applicationId:x.application_id,provider:x.provider,providerSubject:x.provider_subject,subjectId:x.subject_id,accountStatus:x.account_status} : null;
      } finally { db.release(); }
    },
    async link(record) {
      try {
        return await transaction(async db => {
          const a = await db.query(
            "SELECT status FROM shared_auth_accounts WHERE application_id=$1 AND subject_id=$2 FOR UPDATE",
            [record.applicationId,record.subjectId]);
          if (a.rows[0]?.status !== 'active') return false;
          const existing = await db.query(
            "SELECT subject_id FROM shared_auth_external_identities WHERE application_id=$1 AND provider=$2 AND provider_subject=$3",
            [record.applicationId,record.provider,record.providerSubject]);
          if (existing.rowCount) return existing.rows[0].subject_id === record.subjectId;
          const sameProvider = await db.query(
            "SELECT 1 FROM shared_auth_external_identities WHERE application_id=$1 AND subject_id=$2 AND provider=$3",
            [record.applicationId,record.subjectId,record.provider]);
          if (sameProvider.rowCount) return false;
          const now = safeTime((await db.query("SELECT floor(extract(epoch from clock_timestamp()))::bigint AS now")).rows[0].now);
          await db.query(
            "INSERT INTO shared_auth_external_identities (application_id,provider,provider_subject,subject_id,created_at) VALUES ($1,$2,$3,$4,$5)",
            [record.applicationId,record.provider,record.providerSubject,record.subjectId,now]);
          return true;
        });
      } catch (error) { if (error.code === '23505') return false; throw error; }
    },
    async unlink(record) {
      return transaction(async db => {
        const a = await db.query(
          "SELECT status,password_hash FROM shared_auth_accounts WHERE application_id=$1 AND subject_id=$2 FOR UPDATE",
          [record.applicationId,record.subjectId]);
        if (a.rows[0]?.status !== 'active') return false;
        const link = await db.query(
          "SELECT subject_id FROM shared_auth_external_identities WHERE application_id=$1 AND provider=$2 AND provider_subject=$3 FOR UPDATE",
          [record.applicationId,record.provider,record.providerSubject]);
        if (link.rows[0]?.subject_id !== record.subjectId) return false;
        const other = await db.query(
          "SELECT 1 FROM shared_auth_external_identities WHERE application_id=$1 AND subject_id=$2 AND NOT(provider=$3 AND provider_subject=$4) LIMIT 1",
          [record.applicationId,record.subjectId,record.provider,record.providerSubject]);
        if (!a.rows[0].password_hash && !other.rowCount) return false;
        await db.query(
          "DELETE FROM shared_auth_external_identities WHERE application_id=$1 AND provider=$2 AND provider_subject=$3 AND subject_id=$4",
          [record.applicationId,record.provider,record.providerSubject,record.subjectId]);
        return true;
      });
    },
    async getProfile(applicationId, subjectId) {
      const db = await pool.connect();
      try {
        const r = await db.query("SELECT p.schema_version,p.profile_envelope,p.updated_at FROM shared_auth_profiles p JOIN shared_auth_accounts a USING(application_id,subject_id) WHERE p.application_id=$1 AND p.subject_id=$2 AND a.status='active'",
          [applicationId,subjectId]);
        const x = r.rows[0];
        return x ? {schemaVersion:x.schema_version,envelope:x.profile_envelope,updatedAt:safeTime(x.updated_at)} : null;
      } finally { db.release(); }
    },
    async putProfile({applicationId,subjectId,schemaVersion,envelope,updatedAt}) {
      return transaction(async db => {
        const a = await db.query("SELECT status FROM shared_auth_accounts WHERE application_id=$1 AND subject_id=$2 FOR UPDATE",
          [applicationId,subjectId]);
        if (a.rows[0]?.status !== 'active') return false;
        await db.query(
          "INSERT INTO shared_auth_profiles (application_id,subject_id,schema_version,profile_envelope,updated_at) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (application_id,subject_id) DO UPDATE SET schema_version=EXCLUDED.schema_version,profile_envelope=EXCLUDED.profile_envelope,updated_at=EXCLUDED.updated_at",
          [applicationId,subjectId,schemaVersion,envelope,updatedAt]);
        return true;
      });
    },
    async findContact(applicationId, channel, lookupDigest, verifiedOnly = false, lookupKeyTag = null) {
      return transaction(async db=>{
        await legacyLookupLock(db,applicationId,lookupKeyTag);
        const r = await db.query(
          "SELECT c.contact_id,c.subject_id,c.channel,c.lookup_digest,c.contact_envelope,c.is_primary,c.verified_at,c.created_at,c.updated_at FROM shared_auth_contacts c JOIN shared_auth_accounts a USING(application_id,subject_id) WHERE c.application_id=$1 AND c.channel=$2 AND c.lookup_digest=$3 AND a.status='active' AND ($4::boolean=false OR c.verified_at IS NOT NULL)",
          [applicationId,channel,lookupDigest,verifiedOnly]);
        const x = r.rows[0];
        return x ? {contactId:x.contact_id,subjectId:x.subject_id,channel:x.channel,lookupDigest:x.lookup_digest,envelope:x.contact_envelope,isPrimary:x.is_primary,verifiedAt:x.verified_at===null?null:safeTime(x.verified_at),createdAt:safeTime(x.created_at),updatedAt:safeTime(x.updated_at)} : null;
      });
    },
    async findContactTransition(c){
      return transaction(async db=>{
        const active=await transitionLock(db,c);
        const rows=(await db.query("SELECT c.contact_id,c.subject_id,c.channel,c.lookup_digest,c.contact_envelope,c.is_primary,c.verified_at,c.created_at,c.updated_at,a.status,s.source_digest,s.target_digest,s.channel AS shadow_channel FROM shared_auth_contacts c JOIN shared_auth_accounts a USING(application_id,subject_id) LEFT JOIN shared_auth_contact_lookup_shadow s USING(application_id,contact_id) WHERE c.application_id=$1 AND c.channel=$2 AND (c.lookup_digest=$3 OR (s.channel=$2 AND s.target_digest=$4)) LIMIT 2",[c.applicationId,c.channel,c.lookupDigest,c.targetDigest])).rows;
        if(rows.length>1)throw new Error('Contact lookup indexes disagree');
        const x=rows[0];if(!x)return null;
        if(active==='target'&&x.target_digest!==c.targetDigest)throw new Error('Active contact index incomplete');
        if(x.lookup_digest!==c.lookupDigest||(x.target_digest!==null&&(x.source_digest!==c.lookupDigest||x.target_digest!==c.targetDigest||x.shadow_channel!==c.channel)))throw new Error('Contact lookup indexes disagree');
        if(x.status!=='active'||(c.verifiedOnly&&x.verified_at===null))return null;
        return {contactId:x.contact_id,subjectId:x.subject_id,channel:x.channel,lookupDigest:x.lookup_digest,envelope:x.contact_envelope,isPrimary:x.is_primary,verifiedAt:x.verified_at===null?null:safeTime(x.verified_at),createdAt:safeTime(x.created_at),updatedAt:safeTime(x.updated_at)};
      });
    },
    async listContacts(applicationId, subjectId) {
      const db = await pool.connect();
      try {
        const r = await db.query(
          "SELECT c.contact_id,c.subject_id,c.channel,c.lookup_digest,c.contact_envelope,c.is_primary,c.verified_at,c.created_at,c.updated_at FROM shared_auth_contacts c JOIN shared_auth_accounts a USING(application_id,subject_id) WHERE c.application_id=$1 AND c.subject_id=$2 AND a.status='active' ORDER BY c.channel,c.is_primary DESC,c.created_at",
          [applicationId,subjectId]);
        return r.rows.map(x=>({contactId:x.contact_id,subjectId:x.subject_id,channel:x.channel,lookupDigest:x.lookup_digest,envelope:x.contact_envelope,isPrimary:x.is_primary,verifiedAt:x.verified_at===null?null:safeTime(x.verified_at),createdAt:safeTime(x.created_at),updatedAt:safeTime(x.updated_at)}));
      } finally { db.release(); }
    },
    async putContact(r) {
      try { return await transaction(async db => {
        const t=r.lookupTransition;
        if(t){if(t.lookupDigest!==r.lookupDigest)throw new Error('Invalid contact lookup transition');await transitionLock(db,{...t,applicationId:r.applicationId});}
        else await legacyLookupLock(db,r.applicationId,r.lookupKeyTag);
        const a = await db.query("SELECT status FROM shared_auth_accounts WHERE application_id=$1 AND subject_id=$2 FOR UPDATE",[r.applicationId,r.subjectId]);
        if (a.rows[0]?.status !== 'active') return false;
        const old=(await db.query("SELECT subject_id,channel,lookup_digest FROM shared_auth_contacts WHERE application_id=$1 AND contact_id=$2 FOR UPDATE",[r.applicationId,r.contactId])).rows[0];
        if(old&&(old.subject_id!==r.subjectId||old.channel!==r.channel||old.lookup_digest!==r.lookupDigest))return false;
        if(r.isPrimary)await db.query("UPDATE shared_auth_contacts SET is_primary=false,updated_at=$4 WHERE application_id=$1 AND subject_id=$2 AND channel=$3",[r.applicationId,r.subjectId,r.channel,r.updatedAt]);
        if(old){
          await db.query("UPDATE shared_auth_contacts SET contact_envelope=$3,is_primary=$4,updated_at=$5 WHERE application_id=$1 AND contact_id=$2",[r.applicationId,r.contactId,r.envelope,r.isPrimary,r.updatedAt]);
        }else{
          await db.query("INSERT INTO shared_auth_contacts (application_id,contact_id,subject_id,channel,lookup_digest,contact_envelope,is_primary,verified_at,created_at,updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,NULL,$8,$9)",[r.applicationId,r.contactId,r.subjectId,r.channel,r.lookupDigest,r.envelope,r.isPrimary,r.createdAt,r.updatedAt]);
        }
        if(t)await db.query('INSERT INTO shared_auth_contact_lookup_shadow(application_id,contact_id,channel,source_digest,target_digest) VALUES($1,$2,$3,$4,$5) ON CONFLICT(application_id,contact_id) DO UPDATE SET channel=EXCLUDED.channel,source_digest=EXCLUDED.source_digest,target_digest=EXCLUDED.target_digest',[r.applicationId,r.contactId,r.channel,r.lookupDigest,t.targetDigest]);
        return true;
      }); } catch(e){if(e.code==='23505')return false;throw e;}
    },
    async markContactVerified(applicationId, subjectId, contactId, verifiedAt) {
      return transaction(async db => {
        const account=await db.query('SELECT status FROM shared_auth_accounts WHERE application_id=$1 AND subject_id=$2 FOR UPDATE',[applicationId,subjectId]);
        if(account.rows[0]?.status!=='active')return false;
        const r = await db.query(
          "UPDATE shared_auth_contacts SET verified_at=$4,updated_at=$4 WHERE application_id=$1 AND subject_id=$2 AND contact_id=$3 AND verified_at IS NULL AND EXISTS (SELECT 1 FROM shared_auth_accounts a WHERE a.application_id=shared_auth_contacts.application_id AND a.subject_id=shared_auth_contacts.subject_id AND a.status='active')",
          [applicationId,subjectId,contactId,verifiedAt]);
        return r.rowCount === 1;
      });
    },
    async deleteContact(applicationId, subjectId, contactId) {
      return transaction(async db => {
        const account=await db.query('SELECT status FROM shared_auth_accounts WHERE application_id=$1 AND subject_id=$2 FOR UPDATE',[applicationId,subjectId]);
        if(account.rows[0]?.status!=='active')return false;
        const r = await db.query("DELETE FROM shared_auth_contacts WHERE application_id=$1 AND subject_id=$2 AND contact_id=$3 AND EXISTS (SELECT 1 FROM shared_auth_accounts a WHERE a.application_id=shared_auth_contacts.application_id AND a.subject_id=shared_auth_contacts.subject_id AND a.status='active')",
          [applicationId,subjectId,contactId]);
        return r.rowCount === 1;
      });
    },
    async recordConsent({applicationId,subjectId,purpose,documentVersion,acceptedAt}) {
      return transaction(async db => {
        const account=await db.query('SELECT status FROM shared_auth_accounts WHERE application_id=$1 AND subject_id=$2 FOR UPDATE',[applicationId,subjectId]);
        if(!['pending','active'].includes(account.rows[0]?.status))return false;
        const r = await db.query(
          "INSERT INTO shared_auth_consents (application_id,subject_id,purpose,document_version,accepted_at) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (application_id,subject_id,purpose,document_version) DO NOTHING",
          [applicationId,subjectId,purpose,documentVersion,acceptedAt]);
        return r.rowCount === 1;
      });
    },
    async withdrawConsent({applicationId,subjectId,purpose,documentVersion,withdrawnAt}) {
      const db = await pool.connect();
      try {
        const r = await db.query(
          "UPDATE shared_auth_consents SET withdrawn_at=$5 WHERE application_id=$1 AND subject_id=$2 AND purpose=$3 AND document_version=$4 AND withdrawn_at IS NULL",
          [applicationId,subjectId,purpose,documentVersion,withdrawnAt]);
        return r.rowCount === 1;
      } finally { db.release(); }
    }
  };
}
