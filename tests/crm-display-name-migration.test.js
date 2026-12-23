import {test} from 'node:test';
import assert from 'node:assert/strict';
import {migrateDisplayNames} from '../packages/crm-core/migrate-display-names.js';
test('migration resumes and refuses writes outside maintenance',async()=>{
 const scope={applicationId:'fixture',workspaceId:'studio',actorId:'staff'};
 const rows=[{...scope,id:'a',revision:1,displayName:'Synthetic A',status:'archived'},{...scope,id:'b',revision:1,displayName:'Synthetic B',status:'active'}];
 const store={
 async list(s,{after,limit}){const rest=rows.filter(r=>after===null||r.id>after);const entries=rest.slice(0,limit).map(r=>({...r}));return {entries,done:rest.length<=limit,nextAfter:rest.length<=limit?null:entries.at(-1).id};},
 async replaceDisplayName(s,id,rev,old,next){const r=rows.find(r=>r.id===id);if(r.revision!==rev||r.displayName!==old)return false;r.displayName=next;r.revision++;return true;}
 };
 const codec={seal:async(s,id,v)=>'crm-name:v1:'+JSON.stringify([id,v]),open:async(s,id,v)=>{const [bound,name]=JSON.parse(v.slice('crm-name:v1:'.length));if(bound!==id)throw new Error('binding');return name;}};
 const args={scope,store,codec,assertMaintenance:()=>true,limit:1};
 await assert.rejects(migrateDisplayNames({...args,assertMaintenance:()=>false}),/maintenance/);
 const first=await migrateDisplayNames(args);
 assert.deepEqual(first,{migrated:1,verified:0,done:false,nextAfter:'a'});
 assert.equal((await migrateDisplayNames(args)).verified,1);
 assert.equal((await migrateDisplayNames({...args,after:first.nextAfter})).migrated,1);
 assert.equal(rows[0].status,'archived');
 assert.equal(rows[0].revision,2);
});
