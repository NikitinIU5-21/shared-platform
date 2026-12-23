import {migrateDisplayNames} from './migrate-display-names.js';
// Integration port: the barrier adapter must hold an exclusive lease until release.
// All contact writers must participate in the same barrier before this runner is enabled.
export async function runDisplayNameMigrationBatch({barrier,scope,...options}){
 if(typeof barrier?.acquireExclusive!=='function')throw new TypeError('Missing CRM maintenance barrier adapter');
 const lease=await barrier.acquireExclusive({applicationId:scope.applicationId,workspaceId:scope.workspaceId,purpose:'crm.displayName.migration'});
 if(typeof lease?.assertHeld!=='function'||typeof lease?.release!=='function'){
  if(typeof lease?.release==='function')await lease.release();
  throw new Error('Invalid CRM maintenance lease');
 }
 try{
  return await migrateDisplayNames({...options,scope,assertMaintenance:async()=>await lease.assertHeld()===true});
 }finally{await lease.release();}
}
