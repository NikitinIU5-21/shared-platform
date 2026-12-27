import {migrateDisplayNames} from './migrate-display-names.js';
import {createMysqlDisplayNameMigrationStore} from './mysql-store.js';
import {createPostgresDisplayNameMigrationStore} from './postgres-store.js';
const id=v=>{if(typeof v!=='string'||!v.length||v.length>128||/[^\x21-\x7e]/.test(v))throw new TypeError('Invalid migration identifier');return v;};
// Data-only work: build the store from the exact exclusive-transaction connection.
export async function runDisplayNameMigrationBatch({barrier,engine,scope,codec,after=null,limit=50}){
 if(typeof barrier?.withExclusiveTransaction!=='function')throw new TypeError('Missing CRM maintenance transaction barrier');
 if(engine!=='mysql'&&engine!=='postgresql')throw new TypeError('Invalid migration database engine');
 if(after!==null)id(after);
 if(!Number.isInteger(limit)||limit<1||limit>100)throw new TypeError('Invalid migration batch size');
 const s={applicationId:id(scope?.applicationId),workspaceId:id(scope?.workspaceId),actorId:id(scope?.actorId),purpose:'crm.displayName.migration'};
 return barrier.withExclusiveTransaction(s,async db=>{
  const store=engine==='mysql'?createMysqlDisplayNameMigrationStore(db):createPostgresDisplayNameMigrationStore(db);
  let active=true;
  try{return await migrateDisplayNames({scope:s,store,codec,after,limit,assertMaintenance:()=>active});}
  finally{active=false;}
 });
}
