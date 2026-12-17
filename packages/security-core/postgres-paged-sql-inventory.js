import {decryptBytes} from './index.js';
const valid=(v,max)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const sources=[
 ['profiles','shared_auth_profiles r','r.profile_envelope',"r.subject_id AS owner_id,'profile' AS record_id",'r.subject_id','profile'],
 ['contacts','shared_auth_contacts r','r.contact_envelope','r.subject_id AS owner_id,r.contact_id AS record_id','r.contact_id','contact'],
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
  if(!valid(row.owner_id,256)||(kind==='profile'?row.record_id!=='profile':kind==='contact'?!valid(row.record_id,256):!hex(row.record_id)))throw Error('Invalid inventory context');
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
export const SQL_INVENTORY_SOURCES=Object.freeze(sources.map(s=>s[0]));
function cursorValid(cursor,columns,kind){
  return Array.isArray(cursor)&&cursor.length===columns.length&&columns.every((_,i)=>kind==='chunk'&&i===1?Number.isInteger(cursor[i])&&cursor[i]>=0&&cursor[i]<=255:valid(cursor[i],256));
}
// Internal keyset cursor contains row IDs. Do not expose it to clients or logs.
export function createPostgresPagedSqlInventory({pool,keyProvider,authorize,canMaintain}={}){
  if(typeof pool?.query!=='function'||typeof keyProvider?.getKey!=='function'||typeof authorize!=='function'||typeof canMaintain!=='function')throw new TypeError('Invalid inventory configuration');
  return async function page({applicationId,keyId,source,after=null,limit=20,actor}={}){
    const spec=sources.find(s=>s[0]===source);
    if(!spec||!valid(applicationId,256)||!valid(keyId,128)||!Number.isInteger(limit)||limit<1||limit>100)throw new TypeError('Invalid inventory page');
    const [,table,col,fields,order,kind]=spec,columns=order.split(',');
    if(after!==null&&!cursorValid(after,columns,kind))throw new TypeError('Invalid inventory cursor');
    let cursor=after===null?null:after.slice();
    const scope={applicationId,keyId,source,actor,action:'paged_sql_inventory'};
    async function gate(){if(await authorize({...scope})!==true||await canMaintain({...scope})!==true)throw Error('Authenticated inventory denied');}
    const counts={source,total:0,verified:0,matches:0,unknown:0};
    await gate();
    for(let i=0;i<limit;i++){
      await gate();
      const predicate=cursor===null?'':' AND ('+columns.join(',')+') > ('+columns.map((_,j)=>'$'+(j+2)).join(',')+')';
      const sql='SELECT '+fields+','+columns.map((c,j)=>c+' AS cursor_'+j).join(',')+',CASE WHEN octet_length('+col+'::text)<=14000000 THEN '+col+' ELSE NULL END AS envelope FROM '+table+' WHERE r.application_id=$1'+predicate+' ORDER BY '+order+' LIMIT 1';
      const {rows}=await pool.query(sql,cursor===null?[applicationId]:[applicationId,...cursor]);
      if(rows.length===0){await gate();return {coverage:'partial',counts,done:true,nextAfter:null,retirementAuthorized:false};}
      const row=rows[0],next=columns.map((_,j)=>row['cursor_'+j]);
      if(!cursorValid(next,columns,kind)||cursor!==null&&JSON.stringify(next)===JSON.stringify(cursor))throw Error('Invalid inventory cursor from database');
      cursor=next;counts.total++;
      let key,plain;
      try{
        const e=row.envelope,ctx=context(applicationId,row,kind);
        if(!e||!valid(e.keyId,128))throw Error('Invalid envelope');
        key=keyProvider.getKey(e.keyId);
        plain=decryptBytes(e,{key,keyId:e.keyId,context:ctx});
        counts.verified++;if(e.keyId===keyId)counts.matches++;
      }catch{counts.unknown++;}
      finally{if(Buffer.isBuffer(key))key.fill(0);if(Buffer.isBuffer(plain))plain.fill(0);}
    }
    await gate();return {coverage:'partial',counts,done:false,nextAfter:cursor,retirementAuthorized:false};
  };
}
