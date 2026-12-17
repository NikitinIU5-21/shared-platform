const id=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&!/[^\x21-\x7e]/.test(v);
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export function createPostgresNotificationLookupInventoryStore(pool){
  if(typeof pool?.query!=='function')throw new TypeError('Expected PostgreSQL pool');
  return {async inspect({applicationId,ownerDigests}){
    if(!id(applicationId)||!Array.isArray(ownerDigests)||ownerDigests.length>1000||!ownerDigests.every(hex)||new Set(ownerDigests).size!==ownerDigests.length)throw new TypeError('Invalid inventory scope');
    const r=(await pool.query(`WITH jobs AS (SELECT owner_digest,status FROM shared_notification_jobs WHERE application_id=$1),
      prefs AS (SELECT owner_digest FROM shared_notification_preferences WHERE application_id=$1),
      owners AS (SELECT owner_digest FROM jobs WHERE owner_digest IS NOT NULL UNION SELECT owner_digest FROM prefs)
      SELECT (SELECT count(*) FROM jobs) AS jobs,
      (SELECT count(*) FROM jobs WHERE status='processing') AS processing,
      (SELECT count(*) FROM jobs WHERE owner_digest IS NULL) AS ownerless,
      (SELECT count(*) FROM prefs) AS preferences,
      (SELECT count(*) FROM owners) AS owners,
      (SELECT count(*) FROM owners WHERE NOT(owner_digest=ANY($2::varchar[]))) AS unknown_owners,
      (SELECT count(*) FROM shared_notification_rate_limits WHERE application_id=$1) AS rate_buckets`,[applicationId,ownerDigests])).rows[0];
    const out={jobs:Number(r.jobs),processing:Number(r.processing),ownerless:Number(r.ownerless),preferences:Number(r.preferences),owners:Number(r.owners),unknownOwners:Number(r.unknown_owners),rateBuckets:Number(r.rate_buckets)};
    if(!Object.values(out).every(v=>Number.isSafeInteger(v)&&v>=0))throw new Error('Invalid inventory count');
    return out;
  }};
}
