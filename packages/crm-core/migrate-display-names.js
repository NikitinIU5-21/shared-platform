// Offline migration primitive. Caller supplies a maintenance barrier and scoped CAS adapter.
export async function migrateDisplayNames({scope,store,codec,assertMaintenance,after=null,limit=50}){
 if(!Number.isInteger(limit)||limit<1||limit>100)throw new TypeError('Invalid migration batch size');
 if(typeof assertMaintenance!=='function'||await assertMaintenance(scope)!==true)throw new Error('CRM maintenance required');
 if(typeof store?.list!=='function'||typeof store?.replaceDisplayName!=='function'||typeof codec?.seal!=='function'||typeof codec?.open!=='function')throw new TypeError('Invalid CRM migration dependencies');
 const page=await store.list(scope,{after,limit});
 if(!Array.isArray(page.entries)||page.entries.length>limit||typeof page.done!=='boolean'||(!page.done&&(page.entries.length===0||page.nextAfter!==page.entries.at(-1).id||page.nextAfter===after)))throw new Error('Invalid CRM migration page');
 let migrated=0,verified=0;
 for(const row of page.entries){
  if(row.applicationId!==scope.applicationId||row.workspaceId!==scope.workspaceId)throw new Error('CRM migration scope mismatch');
  if(typeof row.displayName!=='string')throw new Error('Invalid stored name');
  if(row.displayName.startsWith('crm-name:v1:')){
   await codec.open(scope,row.id,row.displayName);verified++;continue;
  }
  const sealed=await codec.seal(scope,row.id,row.displayName);
  if(await codec.open(scope,row.id,sealed)!==row.displayName)throw new Error('CRM migration verification failed');
  if(await assertMaintenance(scope)!==true)throw new Error('CRM maintenance required');
  // Adapter must compare original value and revision atomically, including archived contacts.
  if(await store.replaceDisplayName(scope,row.id,row.revision,row.displayName,sealed)!==true)throw new Error('CRM migration conflict');
  migrated++;
 }
 return {migrated,verified,done:page.done,nextAfter:page.nextAfter};
}
