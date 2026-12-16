// Accepts a node-postgres Pool or Client (query(text, values)). No runtime dependency.
export function createPostgresSessionStore(client) {
  if (!client || typeof client.query !== 'function') throw new TypeError('Expected PostgreSQL query client');
  return {
    async insert(r) {
      await client.query('INSERT INTO shared_auth_sessions (application_id, digest, subject_id, created_at, expires_at) VALUES ($1,$2,$3,$4,$5)', [r.applicationId,r.digest,r.subjectId,r.createdAt,r.expiresAt]);
    },
    async insertForExternalIdentity(r,provider,providerSubject) {
      const db=typeof client.totalCount==='number'&&typeof client.connect==='function'?await client.connect():client;
      const release=db!==client&&typeof db.release==='function';
      try {
        await db.query('BEGIN');
        const account=await db.query('SELECT status FROM shared_auth_accounts WHERE application_id=$1 AND subject_id=$2 FOR UPDATE',
          [r.applicationId,r.subjectId]);
        if(account.rows[0]?.status!=='active'){await db.query('COMMIT');return false;}
        const identity=await db.query('SELECT subject_id FROM shared_auth_external_identities WHERE application_id=$1 AND provider=$2 AND provider_subject=$3 FOR UPDATE',
          [r.applicationId,provider,providerSubject]);
        if(identity.rows[0]?.subject_id!==r.subjectId){await db.query('COMMIT');return false;}
        await db.query('INSERT INTO shared_auth_sessions (application_id,digest,subject_id,created_at,expires_at) VALUES ($1,$2,$3,$4,$5)',
          [r.applicationId,r.digest,r.subjectId,r.createdAt,r.expiresAt]);
        await db.query('COMMIT');return true;
      } catch(error) { try{await db.query('ROLLBACK');}catch{} throw error; }
      finally {if(release)db.release();}
    },
    async find(app,digest) {
      const result = await client.query('SELECT s.application_id, s.digest, s.subject_id, s.created_at, s.expires_at, a.status AS account_status FROM shared_auth_sessions s INNER JOIN shared_auth_accounts a ON a.application_id=s.application_id AND a.subject_id=s.subject_id WHERE s.application_id=$1 AND s.digest=$2', [app,digest]);
      const row = result.rows[0];
      if (!row) return null;
      const asTime = value => {
        if (typeof value !== 'number' && (typeof value !== 'string' || !/^[0-9]+$/.test(value) || /[^0-9]/.test(value))) throw new TypeError('Invalid DB timestamp');
        const n = Number(value);
        if (!Number.isSafeInteger(n) || n < 0) throw new TypeError('Invalid DB timestamp');
        return n;
      };
      return {applicationId:row.application_id,digest:row.digest,subjectId:row.subject_id,accountStatus:row.account_status,createdAt:asTime(row.created_at),expiresAt:asTime(row.expires_at)};
    },
    async revoke(app,digest) {
      await client.query('DELETE FROM shared_auth_sessions WHERE application_id=$1 AND digest=$2',[app,digest]);
    },
    async revokeSubject(app,subject) {
      const r = await client.query('DELETE FROM shared_auth_sessions WHERE application_id=$1 AND subject_id=$2',[app,subject]);
      return r.rowCount;
    },
    async purgeExpired(app,now) {
      if (!Number.isSafeInteger(now) || now < 0) throw new TypeError('Invalid timestamp');
      const r = await client.query('DELETE FROM shared_auth_sessions WHERE application_id=$1 AND expires_at <= $2',[app,now]);
      return r.rowCount;
    }
  };
}
