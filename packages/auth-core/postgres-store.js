// Accepts a node-postgres Pool or Client (query(text, values)). No runtime dependency.
export function createPostgresSessionStore(client) {
  if (!client || typeof client.query !== 'function') throw new TypeError('Expected PostgreSQL query client');
  return {
    async insert(r) {
      await client.query('INSERT INTO shared_auth_sessions (application_id, digest, subject_id, created_at, expires_at) VALUES ($1,$2,$3,$4,$5)', [r.applicationId,r.digest,r.subjectId,r.createdAt,r.expiresAt]);
    },
    async find(app,digest) {
      const result = await client.query('SELECT application_id, digest, subject_id, created_at, expires_at FROM shared_auth_sessions WHERE application_id=$1 AND digest=$2', [app,digest]);
      const row = result.rows[0];
      if (!row) return null;
      const asTime = value => {
        if (typeof value !== 'number' && (typeof value !== 'string' || !/^[0-9]+$/.test(value) || /[^0-9]/.test(value))) throw new TypeError('Invalid DB timestamp');
        const n = Number(value);
        if (!Number.isSafeInteger(n) || n < 0) throw new TypeError('Invalid DB timestamp');
        return n;
      };
      return {applicationId:row.application_id,digest:row.digest,subjectId:row.subject_id,createdAt:asTime(row.created_at),expiresAt:asTime(row.expires_at)};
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
