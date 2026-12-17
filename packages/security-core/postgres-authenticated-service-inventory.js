import {decryptBytes} from './index.js';
const valid=(v,max)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const sources=[
 ['notificationJobs','shared_notification_jobs r','r.payload_envelope',"'notification-queue' AS owner_id,r.job_id AS record_id",'r.job_id','queue'],
 ['telegramBindings','shared_telegram_bindings r','r.chat_envelope','r.subject_id AS owner_id,r.attempt_id AS record_id,r.bot_id','r.bot_id,r.subject_id','telegram'],
 ['telegramAttempts','shared_telegram_attempts r','r.chat_envelope','r.subject_id AS owner_id,r.attempt_id AS record_id,r.bot_id','r.bot_id,r.subject_id','telegram'],
 ['maxBindings','shared_max_bindings r','r.user_envelope','r.subject_id AS owner_id,r.attempt_id AS record_id,r.bot_id','r.bot_id,r.subject_id','max'],
 ['maxAttempts','shared_max_attempts r','r.user_envelope','r.subject_id AS owner_id,r.attempt_id AS record_id,r.bot_id','r.bot_id,r.subject_id','max'],
 ['exportArchives','shared_export_archives r','r.envelope','r.subject_id AS owner_id,r.archive_id AS record_id','r.archive_id','archive'],
 ['streamSeals','shared_stream_exports r','r.seal','r.subject_id AS owner_id,r.archive_id AS record_id','r.archive_id','seal'],
 ['streamChunks','shared_stream_export_chunks r LEFT JOIN shared_stream_exports p ON p.application_id=r.application_id AND p.archive_id=r.archive_id','r.envelope','p.subject_id AS owner_id,r.archive_id AS record_id,r.chunk_index','r.archive_id,r.chunk_index','chunk']
];
function context(applicationId,row,kind){
  if(!valid(row.owner_id,256)||!hex(row.record_id))throw Error('Invalid inventory context');
  let objectId=row.record_id;
  if(kind==='telegram'||kind==='max'){
    if(typeof row.bot_id!=='string'||!/^[1-9][0-9]{0,15}$/.test(row.bot_id))throw Error('Invalid bot ID');
    objectId=kind+':'+row.bot_id+':'+row.record_id;
  }else if(kind==='archive')objectId='export:'+row.record_id;
  else if(kind==='seal')objectId='stream-export:'+row.record_id+':seal';
  else if(kind==='chunk'){
    if(!Number.isInteger(row.chunk_index)||row.chunk_index<0||row.chunk_index>255)throw Error('Invalid chunk index');
    objectId='stream-export:'+row.record_id+':chunk:'+row.chunk_index;
  }
  return {applicationId,ownerId:row.owner_id,objectId};
}
// One bounded read per row; the host must maintain a continuous write fence.
export function createPostgresAuthenticatedServiceInventory({pool,keyProvider,authorize,canMaintain}={}){
  if(typeof pool?.query!=='function'||typeof keyProvider?.getKey!=='function'||typeof authorize!=='function'||typeof canMaintain!=='function')throw new TypeError('Invalid inventory configuration');
  return async function inspect({applicationId,keyId,actor,limit=20}={}){
    if(!valid(applicationId,256)||!valid(keyId,128)||!Number.isInteger(limit)||limit<1||limit>100)throw new TypeError('Invalid inventory scope');
    const scope={applicationId,keyId,actor,action:'authenticated_service_inventory'};
    async function gate(){if(await authorize({...scope})!==true||await canMaintain({...scope})!==true)throw Error('Authenticated inventory denied');}
    await gate();
    const counts=[];
    for(const [source,table,col,fields,order,kind] of sources){
      const count={source,total:0,verified:0,matches:0,unknown:0};
      for(let offset=0;offset<=limit;offset++){
        await gate();
        const {rows}=await pool.query('SELECT '+fields+',CASE WHEN octet_length('+col+'::text)<=14000000 THEN '+col+' ELSE NULL END AS envelope FROM '+table+' WHERE r.application_id=$1 ORDER BY '+order+' LIMIT 1 OFFSET $2',[applicationId,offset]);
        if(rows.length===0)break;
        if(offset===limit)return {coverage:'partial',complete:false,reason:'limit_exceeded',retirementAuthorized:false};
        const row=rows[0];count.total++;
        let key,plain;
        try{
          const e=row.envelope,ctx=context(applicationId,row,kind);
          if(!e||!valid(e.keyId,128))throw Error('Invalid envelope');
          key=keyProvider.getKey(e.keyId);
          plain=decryptBytes(e,{key,keyId:e.keyId,context:ctx});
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
