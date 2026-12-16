import {createSessionToken, sessionTokenDigest} from './index.js';

const MAX_TTL = 30 * 24 * 60 * 60;
function id(value) {
  if (typeof value !== 'string' || value.length < 1 || value.length > 256 || /[^\x21-\x7e]/.test(value)) throw new TypeError('Invalid identifier');
  return value;
}
function timestamp(value) {
  if (!Number.isSafeInteger(value) || value < 0 || value > Number.MAX_SAFE_INTEGER - MAX_TTL) throw new TypeError('Invalid timestamp');
  return value;
}
// Store contract: insert(record) rejects duplicates; find(app,digest) returns
// record or null; revoke(app,digest) atomically deletes or marks revoked.
export function createSessionService({store, applicationId, ttlSeconds = 86400, now = () => Math.floor(Date.now()/1000)}) {
  const app = id(applicationId);
  if (!store || !['insert','find','revoke'].every(k => typeof store[k] === 'function')) throw new TypeError('Invalid store');
  if (!Number.isInteger(ttlSeconds) || ttlSeconds < 60 || ttlSeconds > MAX_TTL) throw new TypeError('Invalid TTL');
  return {
    async issue(subjectId) {
      const subject = id(subjectId);
      const createdAt = timestamp(now());
      const expiresAt = createdAt + ttlSeconds;
      const {token,digest} = createSessionToken();
      await store.insert({applicationId:app,subjectId:subject,digest,createdAt,expiresAt});
      return {token,expiresAt};
    },
    async issueForExternalIdentity(subjectId,provider,providerSubject) {
      const subject=id(subjectId),providerId=id(provider),external=id(providerSubject);
      if(typeof store.insertForExternalIdentity!=='function')throw new TypeError('External session store is not configured');
      const createdAt=timestamp(now()),expiresAt=createdAt+ttlSeconds;
      const {token,digest}=createSessionToken();
      const inserted=await store.insertForExternalIdentity({applicationId:app,subjectId:subject,digest,createdAt,expiresAt},providerId,external);
      if(inserted!==true)return null;
      return {token,expiresAt};
    },
    async verify(token) {
      let digest;
      try { digest = sessionTokenDigest(token); } catch { return null; }
      const record = await store.find(app,digest);
      const time = timestamp(now());
      if (!record || record.accountStatus !== 'active' || record.revokedAt != null || record.applicationId !== app || record.digest !== digest ||
          !Number.isSafeInteger(record.createdAt) || !Number.isSafeInteger(record.expiresAt) ||
          record.createdAt < 0 || record.createdAt > time || record.expiresAt <= time ||
          record.expiresAt <= record.createdAt || record.expiresAt - record.createdAt > MAX_TTL) return null;
      try { id(record.subjectId); } catch { return null; }
      return {subjectId:record.subjectId,expiresAt:record.expiresAt};
    },
    async revoke(token) {
      let digest;
      try { digest = sessionTokenDigest(token); } catch { return; }
      await store.revoke(app,digest);
    }
  };
}
