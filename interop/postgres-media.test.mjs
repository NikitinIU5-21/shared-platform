import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {createMediaHolds} from '../packages/media-core/legal-holds.js';
import {createPostgresMediaHoldStore} from '../packages/media-core/postgres-hold-store.js';
import {createPostgresMediaMetadataStore} from '../packages/media-core/postgres-store.js';

test('PostgreSQL media metadata store is app-scoped and deletion is idempotent',async()=>{
  if(!process.env.TEST_PG_URL)throw Error('TEST_PG_URL required');
  const pool=new pg.Pool({connectionString:process.env.TEST_PG_URL});
  try{
    const exists=await pool.query("SELECT to_regclass('public.shared_media_objects') AS media");
    if(!exists.rows[0].media)await pool.query(await readFile(new URL('../database/postgresql/008_media.sql',import.meta.url),'utf8'));
    if(!(await pool.query("SELECT to_regclass('public.shared_media_holds') AS t")).rows[0].t)await pool.query(await readFile(new URL('../database/postgresql/014_media_holds.sql',import.meta.url),'utf8'));
    const store=createPostgresMediaMetadataStore(pool),applicationId='media-it-'+randomUUID(),otherApp='media-it-other-'+randomUUID();
    const objectId=randomUUID(),metadata={applicationId,objectId,ownerId:'user-1',mimeType:'image/webp',
      sizeBytes:1234,width:100,height:200,keyId:'media-key-1',createdAt:1700000000,status:'active'};
    assert.equal(await store.insert(metadata),true);
    assert.equal(await store.insert(metadata),false);
    assert.deepEqual(await store.find(applicationId,objectId),metadata);
    assert.equal(await store.find(otherApp,objectId),null);
    const holds=createMediaHolds({applicationId,store:createPostgresMediaHoldStore(pool),authorize:c=>c.context==='admin'});
    const input={objectId,context:'admin'};
    await assert.rejects(holds.place({...input,context:'guest'}),/forbidden/);
    const h1=await holds.place(input),h2=await holds.place(input);
    assert.equal((await holds.list(input)).length,2);
    assert.equal(await createMediaHolds({applicationId:otherApp,store:createPostgresMediaHoldStore(pool),authorize:()=>true}).place(input),null);
    assert.equal(await store.markDeleting({applicationId,objectId,ownerId:'user-1'}),false);
    await assert.rejects(pool.query("UPDATE shared_media_objects SET status='deleting' WHERE application_id=$1 AND object_id=$2",[applicationId,objectId]),{code:'23503'});
    await assert.rejects(pool.query("DELETE FROM shared_media_objects WHERE application_id=$1 AND object_id=$2",[applicationId,objectId]),{code:'23503'});
    assert.equal(await holds.release({...input,holdId:h1.holdId}),true);
    assert.equal(await store.markDeleting({applicationId,objectId,ownerId:'user-1'}),false);
    assert.equal(await holds.release({...input,holdId:h2.holdId}),true);
    assert.equal(await store.markDeleting({applicationId,objectId,ownerId:'wrong-owner'}),false);
    assert.equal(await store.markDeleting({applicationId,objectId,ownerId:'user-1'}),true);
    assert.equal(await store.markDeleting({applicationId,objectId,ownerId:'user-1'}),true);
    assert.equal((await store.find(applicationId,objectId)).status,'deleting');
    assert.equal(await holds.place(input),null);
    assert.equal(await store.delete({applicationId,objectId,ownerId:'wrong-owner'}),false);
    assert.equal(await store.delete({applicationId,objectId,ownerId:'user-1'}),true);
    assert.equal(await store.delete({applicationId,objectId,ownerId:'user-1'}),false);
    assert.equal(await store.find(applicationId,objectId),null);
    await assert.rejects(store.insert({...metadata,objectId:'../../escape'}));
    await assert.rejects(store.insert({...metadata,sizeBytes:0}));
    await assert.rejects(store.insert({...metadata,mimeType:'image/svg+xml'}));
  }finally{await pool.end();}
});
