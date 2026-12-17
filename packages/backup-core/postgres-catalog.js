import {MAX_BACKUP_CHUNK_BYTES} from './index.js';
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=(v,max)=>typeof v==='string'&&v.length>=1&&v.length<=max&&!/[^\x21-\x7e]/.test(v);
const invalid=()=>{throw Error('Invalid backup catalog record');};
function scope(v){if(!id(v?.applicationId,256)||!id(v.environment,128)||!hex(v.backupId))invalid();return {applicationId:v.applicationId,environment:v.environment,backupId:v.backupId};}
function targets(v){
  if(!Array.isArray(v)||v.length<1||v.length>32)invalid();
  const out=[];for(const t of v){if(typeof t!=='string'||!/^[a-z][a-z0-9_-]{0,63}$/.test(t)||out.includes(t))invalid();out.push(t);}return out;
}
function ref(v){if(!hex(v?.objectId)||!id(v.keyId,128)||!Number.isInteger(v.size)||v.size<35||v.size>MAX_BACKUP_CHUNK_BYTES)invalid();return {objectId:v.objectId,size:v.size,keyId:v.keyId};}
function equalRef(a,b){const x=ref(a),y=ref(b);return x.objectId===y.objectId&&x.size===y.size&&x.keyId===y.keyId;}
function readPin(v,c,all,codec){
  const reference=ref(v?.reference),eligibleTargets=targets(v?.eligibleTargets);
  if(!eligibleTargets.every(t=>all.includes(t))||typeof v.bytes!=='string'||v.bytes.length>Math.ceil(MAX_BACKUP_CHUNK_BYTES/3)*4)invalid();
  const bytes=Buffer.from(v.bytes,'base64');
  if(bytes.length!==reference.size||bytes.toString('base64')!==v.bytes)invalid();
  const manifest=codec.open({...c,reference,bytes});
  return {reference,eligibleTargets,bytes,chunkCount:manifest.chunkCount,totalBytes:manifest.totalBytes};
}
function result(v,p,all){
  if(!equalRef(v?.reference,p.reference)||v.chunkCount!==p.chunkCount||v.totalBytes!==p.totalBytes||!Array.isArray(v.results)||v.results.length!==all.length||!Array.isArray(v.completeTargets))invalid();
  const rows=[],complete=[];
  for(const [i,t] of all.entries()){
    const row=v.results[i];
    if(row?.target!==t||!['verified','denied','unverified','unavailable'].includes(row.status))invalid();
    if(row.status==='verified'){if(!p.eligibleTargets.includes(t))invalid();complete.push(t);}
    rows.push({target:t,status:row.status});
  }
  if(v.completeTargets.length!==complete.length||!complete.every(t=>v.completeTargets.includes(t))||v.allVerified!==(complete.length===all.length))invalid();
  return {reference:p.reference,chunkCount:p.chunkCount,totalBytes:p.totalBytes,results:rows,completeTargets:complete,allVerified:v.allVerified};
}
// Metadata only: recorded delivery is historical, not proof of present recoverability.
function listRow(row){
  if(!hex(row.backup_id)||!['reserved','pinned','recorded'].includes(row.state))invalid();
  const all=targets(JSON.parse(row.targets));
  const millis=v=>{if(typeof v!=='string'||!/^(0|[1-9][0-9]*)$/.test(v)||!Number.isSafeInteger(Number(v)))invalid();return Number(v);};
  const createdAt=millis(row.created_ms),updatedAt=millis(row.updated_ms);
  if(updatedAt<createdAt)invalid();
  let delivery=null;
  if(row.state==='recorded'){
    const r=JSON.parse(row.result);
    if(!Number.isInteger(r?.chunkCount)||r.chunkCount<0||r.chunkCount>8192||!Number.isSafeInteger(r.totalBytes)||r.totalBytes<r.chunkCount||r.totalBytes>r.chunkCount*4194143||!Array.isArray(r.results)||r.results.length!==all.length||!Array.isArray(r.completeTargets))invalid();
    const counts={verified:0,denied:0,unverified:0,unavailable:0},complete=[];
    for(const [i,t] of all.entries()){const item=r.results[i];if(item?.target!==t||!Object.hasOwn(counts,item.status))invalid();counts[item.status]++;if(item.status==='verified')complete.push(t);}
    if(r.completeTargets.length!==complete.length||!complete.every(t=>r.completeTargets.includes(t))||r.allVerified!==(complete.length===all.length))invalid();
    delivery={chunkCount:r.chunkCount,totalBytes:r.totalBytes,counts,allVerified:r.allVerified};
  }else if(row.result!==null)invalid();
  return {backupId:row.backup_id,state:row.state,createdAt,updatedAt,targetCount:all.length,delivery};
}
export function createPostgresBackupCatalog({pool,manifestCodec,authorize}={}){
  if(typeof pool?.query!=='function'||typeof manifestCodec?.open!=='function'||typeof authorize!=='function')throw Error('Invalid backup catalog configuration');
  async function gate(v,action){const c=scope(v);if(await authorize({...c,actor:v.actor,action})!==true)throw Error('Backup catalog denied');return c;}
  const args=c=>[c.applicationId,c.environment,c.backupId];
  const where='application_id=$1 AND environment=$2 AND backup_id=$3';
  async function row(c){return (await pool.query('SELECT state,targets,pin,result FROM shared_backup_catalog WHERE '+where,args(c))).rows[0];}
  return Object.freeze({
    async list(v={}){
      if(!id(v.applicationId,256)||!id(v.environment,128))invalid();
      const c={applicationId:v.applicationId,environment:v.environment},state=v.state??null,after=v.after??null,limit=v.limit??25;
      if(state!==null&&!['reserved','pinned','recorded'].includes(state)||after!==null&&!hex(after)||!Number.isInteger(limit)||limit<1||limit>100)invalid();
      const check=async()=>{if(await authorize({...c,actor:v.actor,action:'backup_catalog_list'})!==true)throw Error('Backup catalog denied');};
      await check();
      const params=[c.applicationId,c.environment],conditions=['a.application_id=$1','a.environment=$2'];
      if(after!==null){
        const exists=await pool.query('SELECT 1 FROM shared_backup_catalog WHERE application_id=$1 AND environment=$2 AND backup_id=$3',[...params,after]);
        if(exists.rowCount!==1)invalid();
        params.push(after);
        conditions.push('(a.created_at,a.backup_id)<(SELECT created_at,backup_id FROM shared_backup_catalog WHERE application_id=$1 AND environment=$2 AND backup_id=$3)');
      }
      if(state!==null){params.push(state);conditions.push('a.state={const c=await gate(v,'backup_catalog_reserve'),all=targets(v.targets);
      const r=await pool.query("INSERT INTO shared_backup_catalog(application_id,environment,backup_id,state,targets) VALUES($1,$2,$3,'reserved',$4) ON CONFLICT DO NOTHING",[...args(c),JSON.stringify(all)]);return r.rowCount===1;},
    async pinManifest(v){
      const c=await gate(v,'backup_catalog_pin'),old=await row(c);
      if(!old||old.state!=='reserved')return false;
      if(!Buffer.isBuffer(v.bytes)||v.bytes.length>MAX_BACKUP_CHUNK_BYTES)invalid();
      const p=readPin({...v,bytes:v.bytes.toString('base64')},c,targets(JSON.parse(old.targets)),manifestCodec);
      await gate(v,'backup_catalog_pin');
      const pin=JSON.stringify({reference:p.reference,eligibleTargets:p.eligibleTargets,bytes:p.bytes.toString('base64')});
      return (await pool.query("UPDATE shared_backup_catalog SET state='pinned',pin=$4,updated_at=CURRENT_TIMESTAMP WHERE "+where+" AND state='reserved'",[...args(c),pin])).rowCount===1;
    },
    async recordResult(v){
      const c=await gate(v,'backup_catalog_record'),old=await row(c);
      if(!old||old.state!=='pinned')return false;
      const all=targets(JSON.parse(old.targets)),p=readPin(JSON.parse(old.pin),c,all,manifestCodec),r=result(v.result,p,all);
      await gate(v,'backup_catalog_record');
      return (await pool.query("UPDATE shared_backup_catalog SET state='recorded',result=$4,updated_at=CURRENT_TIMESTAMP WHERE "+where+" AND state='pinned'",[...args(c),JSON.stringify(r)])).rowCount===1;
    },
    async read(v){
      const c=await gate(v,'backup_catalog_read'),old=await row(c);
      if(!old)return null;
      const all=targets(JSON.parse(old.targets));
      if(old.state==='reserved'){await gate(v,'backup_catalog_read');return {state:'reserved',targets:all,pin:null,result:null};}
      if(!['pinned','recorded'].includes(old.state))invalid();
      const p=readPin(JSON.parse(old.pin),c,all,manifestCodec);
      const r=old.state==='recorded'?result(JSON.parse(old.result),p,all):null;
      await gate(v,'backup_catalog_read');
      return {state:old.state,targets:all,pin:p,result:r};
    }
  });
}
+params.length);}
      params.push(limit+1);
      const sql='SELECT a.backup_id,a.state,CASE WHEN octet_length(a.targets)<=4096 THEN a.targets END AS targets,CASE WHEN octet_length(a.result)<=16384 THEN a.result END AS result,floor(extract(epoch from a.created_at)*1000)::text AS created_ms,floor(extract(epoch from a.updated_at)*1000)::text AS updated_ms FROM shared_backup_catalog a WHERE '+conditions.join(' AND ')+' ORDER BY a.created_at DESC,a.backup_id DESC LIMIT {const c=await gate(v,'backup_catalog_reserve'),all=targets(v.targets);
      const r=await pool.query("INSERT INTO shared_backup_catalog(application_id,environment,backup_id,state,targets) VALUES($1,$2,$3,'reserved',$4) ON CONFLICT DO NOTHING",[...args(c),JSON.stringify(all)]);return r.rowCount===1;},
    async pinManifest(v){
      const c=await gate(v,'backup_catalog_pin'),old=await row(c);
      if(!old||old.state!=='reserved')return false;
      if(!Buffer.isBuffer(v.bytes)||v.bytes.length>MAX_BACKUP_CHUNK_BYTES)invalid();
      const p=readPin({...v,bytes:v.bytes.toString('base64')},c,targets(JSON.parse(old.targets)),manifestCodec);
      await gate(v,'backup_catalog_pin');
      const pin=JSON.stringify({reference:p.reference,eligibleTargets:p.eligibleTargets,bytes:p.bytes.toString('base64')});
      return (await pool.query("UPDATE shared_backup_catalog SET state='pinned',pin=$4,updated_at=CURRENT_TIMESTAMP WHERE "+where+" AND state='reserved'",[...args(c),pin])).rowCount===1;
    },
    async recordResult(v){
      const c=await gate(v,'backup_catalog_record'),old=await row(c);
      if(!old||old.state!=='pinned')return false;
      const all=targets(JSON.parse(old.targets)),p=readPin(JSON.parse(old.pin),c,all,manifestCodec),r=result(v.result,p,all);
      await gate(v,'backup_catalog_record');
      return (await pool.query("UPDATE shared_backup_catalog SET state='recorded',result=$4,updated_at=CURRENT_TIMESTAMP WHERE "+where+" AND state='pinned'",[...args(c),JSON.stringify(r)])).rowCount===1;
    },
    async read(v){
      const c=await gate(v,'backup_catalog_read'),old=await row(c);
      if(!old)return null;
      const all=targets(JSON.parse(old.targets));
      if(old.state==='reserved'){await gate(v,'backup_catalog_read');return {state:'reserved',targets:all,pin:null,result:null};}
      if(!['pinned','recorded'].includes(old.state))invalid();
      const p=readPin(JSON.parse(old.pin),c,all,manifestCodec);
      const r=old.state==='recorded'?result(JSON.parse(old.result),p,all):null;
      await gate(v,'backup_catalog_read');
      return {state:old.state,targets:all,pin:p,result:r};
    }
  });
}
+params.length;
      const rows=(await pool.query(sql,params)).rows,more=rows.length>limit;
      const items=rows.slice(0,limit).map(listRow);
      await check();
      return {items,nextAfter:more?items.at(-1).backupId:null,coverage:'catalog-metadata-only',restoreVerified:false};
    },
    async reserveId(v){const c=await gate(v,'backup_catalog_reserve'),all=targets(v.targets);
      const r=await pool.query("INSERT INTO shared_backup_catalog(application_id,environment,backup_id,state,targets) VALUES($1,$2,$3,'reserved',$4) ON CONFLICT DO NOTHING",[...args(c),JSON.stringify(all)]);return r.rowCount===1;},
    async pinManifest(v){
      const c=await gate(v,'backup_catalog_pin'),old=await row(c);
      if(!old||old.state!=='reserved')return false;
      if(!Buffer.isBuffer(v.bytes)||v.bytes.length>MAX_BACKUP_CHUNK_BYTES)invalid();
      const p=readPin({...v,bytes:v.bytes.toString('base64')},c,targets(JSON.parse(old.targets)),manifestCodec);
      await gate(v,'backup_catalog_pin');
      const pin=JSON.stringify({reference:p.reference,eligibleTargets:p.eligibleTargets,bytes:p.bytes.toString('base64')});
      return (await pool.query("UPDATE shared_backup_catalog SET state='pinned',pin=$4,updated_at=CURRENT_TIMESTAMP WHERE "+where+" AND state='reserved'",[...args(c),pin])).rowCount===1;
    },
    async recordResult(v){
      const c=await gate(v,'backup_catalog_record'),old=await row(c);
      if(!old||old.state!=='pinned')return false;
      const all=targets(JSON.parse(old.targets)),p=readPin(JSON.parse(old.pin),c,all,manifestCodec),r=result(v.result,p,all);
      await gate(v,'backup_catalog_record');
      return (await pool.query("UPDATE shared_backup_catalog SET state='recorded',result=$4,updated_at=CURRENT_TIMESTAMP WHERE "+where+" AND state='pinned'",[...args(c),JSON.stringify(r)])).rowCount===1;
    },
    async read(v){
      const c=await gate(v,'backup_catalog_read'),old=await row(c);
      if(!old)return null;
      const all=targets(JSON.parse(old.targets));
      if(old.state==='reserved'){await gate(v,'backup_catalog_read');return {state:'reserved',targets:all,pin:null,result:null};}
      if(!['pinned','recorded'].includes(old.state))invalid();
      const p=readPin(JSON.parse(old.pin),c,all,manifestCodec);
      const r=old.state==='recorded'?result(JSON.parse(old.result),p,all):null;
      await gate(v,'backup_catalog_read');
      return {state:old.state,targets:all,pin:p,result:r};
    }
  });
}
