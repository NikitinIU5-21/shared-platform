import {createHmac} from 'node:crypto';
const keys=['channel:email','channel:phone','channel:telegram','channel:max','channel:webpush','kind:reminder','kind:system'];
const validId=v=>typeof v==='string'&&v.length>0&&v.length<=256&&!/[^\x21-\x7e]/.test(v);
const validDigest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function scope(applicationId,ownerDigest){if(!validId(applicationId)||!validDigest(ownerDigest))throw new TypeError('Invalid preference scope');}
function setting(key,enabled){if(!keys.includes(key)||typeof enabled!=='boolean')throw new TypeError('Invalid notification preference');}
export function createPostgresNotificationPreferenceStore(pool){
  if(typeof pool?.query!=='function')throw new TypeError('Invalid preference pool');
  return {
    async read({applicationId,ownerDigest}){
      scope(applicationId,ownerDigest);
      const r=await pool.query('SELECT preference_key,enabled FROM shared_notification_preferences WHERE application_id=$1 AND owner_digest=$2',[applicationId,ownerDigest]);
      return Object.fromEntries(r.rows.map(x=>[x.preference_key,x.enabled]));
    },
    async write({applicationId,ownerDigest,key,enabled}){
      scope(applicationId,ownerDigest);setting(key,enabled);
      await pool.query('INSERT INTO shared_notification_preferences(application_id,owner_digest,preference_key,enabled) VALUES($1,$2,$3,$4) ON CONFLICT(application_id,owner_digest,preference_key) DO UPDATE SET enabled=EXCLUDED.enabled',[applicationId,ownerDigest,key,enabled]);
    }
  };
}
export function createNotificationPreferences({store,applicationId,lookupKey,defaultEnabled=false}){
  if(typeof store?.read!=='function'||typeof store?.write!=='function'||!validId(applicationId)||!Buffer.isBuffer(lookupKey)||lookupKey.length!==32||typeof defaultEnabled!=='boolean')throw new TypeError('Invalid notification preferences configuration');
  function owner(ownerId){if(!validId(ownerId))throw new TypeError('Invalid preference owner');return createHmac('sha256',lookupKey).update(['notification-owner-v1',applicationId,ownerId].join('\0')).digest('hex');}
  async function read(ownerDigest){
    const values=await store.read({applicationId,ownerDigest});
    if(!values||typeof values!=='object'||Array.isArray(values))throw new TypeError('Invalid stored preferences');
    return Object.fromEntries(keys.map(k=>[k,Object.hasOwn(values,k)?(typeof values[k]==='boolean'?values[k]:(()=>{throw new TypeError('Invalid stored preference');})()):defaultEnabled]));
  }
  return {
    get:ownerId=>read(owner(ownerId)),
    async set({ownerId,key,enabled}){setting(key,enabled);await store.write({applicationId,ownerDigest:owner(ownerId),key,enabled});},
    async allows(job){
      if(job?.applicationId!==applicationId)return false;
      const {channel,kind}=job.message??{};
      if(!keys.includes('channel:'+channel))return false;
      if(kind==='password_changed')return true;
      if(!validDigest(job.ownerDigest)||!keys.includes('kind:'+kind))return false;
      const values=await read(job.ownerDigest);return values['channel:'+channel]&&values['kind:'+kind];
    }
  };
}
