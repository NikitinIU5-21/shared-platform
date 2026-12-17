import {decryptBytes} from './index.js';
const valid=(v,max)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
const sources=[['profiles','shared_auth_profiles','profile_envelope','subject_id',"'profile'"],['contacts','shared_auth_contacts','contact_envelope','contact_id','contact_id']];
// Bounded read-only verification of every envelope in two auth tables, not just matching key IDs.
export function createPostgresAuthenticatedProfileInventory({pool,keyProvider,authorize,canMaintain}={}){
  if(typeof pool?.query!=='function'||typeof keyProvider?.getKey!=='function'||typeof authorize!=='function'||typeof canMaintain!=='function')throw new TypeError('Invalid inventory configuration');
  return async function inspect({applicationId,keyId,actor,limit=200}={}){
    if(!valid(applicationId,256)||!valid(keyId,128)||!Number.isInteger(limit)||limit<1||limit>500)throw new TypeError('Invalid inventory scope');
    const scope={applicationId,keyId,actor,action:'authenticated_profile_inventory'};
    async function gate(){if(await authorize({...scope})!==true||await canMaintain({...scope})!==true)throw new Error('Authenticated inventory denied');}
    await gate();
    const counts=[];
    for(const [source,table,col,pk,obj] of sources){
      const {rows}=await pool.query("SELECT subject_id, "+obj+" AS object_id, CASE WHEN octet_length("+col+"::text)<=65536 THEN "+col+" ELSE NULL END AS envelope FROM "+table+" WHERE application_id=$1 ORDER BY "+pk+" LIMIT $2",[applicationId,limit+1]);
      if(rows.length>limit)return {coverage:'partial',complete:false,reason:'limit_exceeded',retirementAuthorized:false};
      const count={source,total:rows.length,verified:0,matches:0,unknown:0};
      for(const row of rows){
        await gate();
        let key,plain;
        try{
          const e=row.envelope;
          if(!valid(row.subject_id,256)||!valid(row.object_id,256)||!e||!valid(e.keyId,128)||typeof e.data!=='string'||e.data.length>65536)throw Error('Invalid envelope');
          key=keyProvider.getKey(e.keyId);
          plain=decryptBytes(e,{key,keyId:e.keyId,context:{applicationId,ownerId:row.subject_id,objectId:row.object_id}});
          count.verified++;if(e.keyId===keyId)count.matches++;
        }catch{count.unknown++;}
        finally{if(Buffer.isBuffer(key))key.fill(0);if(Buffer.isBuffer(plain))plain.fill(0);}
      }
      counts.push(count);
    }
    await gate();
    return {coverage:'partial',complete:counts.every(c=>c.unknown===0),counts,retirementAuthorized:false};
  };
}
