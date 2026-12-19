import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {createPostgresMediaQuotaStore} from '../packages/media-core/postgres-quota-store.js';
import {createMediaQuotaService} from '../packages/media-core/quotas.js';
test('concurrent reservations cannot exceed durable quota',async()=>{
 if(!process.env.TEST_PG_URL)throw Error('TEST_PG_URL required');
 const pool=new pg.Pool({connectionString:process.env.TEST_PG_URL,max:8});
 const applicationId='quota-'+randomUUID();
 try{
  await pool.query(await readFile(new URL('../database/postgresql/040_media_quotas.sql',import.meta.url),'utf8'));
  const store=createPostgresMediaQuotaStore(pool);
  const q=createMediaQuotaService({store,applicationId,maxObjects:3,maxBytes:100});
  const ids=Array.from({length:12},()=>randomUUID());
  const results=await Promise.allSettled(ids.map(objectId=>q.reserve({ownerId:'owner',objectId,estimatedBytes:40})));
  assert.equal(results.filter(r=>r.status==='fulfilled').length,2);
  assert.equal(results.filter(r=>r.status==='rejected'&&r.reason.code==='MEDIA_QUOTA_EXCEEDED').length,10);
  const id=ids[results.findIndex(r=>r.status==='fulfilled')];
  await q.commit({ownerId:'owner',objectId:id,actualBytes:30});
  await q.commit({ownerId:'owner',objectId:id,actualBytes:30});
  await assert.rejects(q.commit({ownerId:'owner',objectId:id,actualBytes:31}));
  assert.equal((await q.usage({ownerId:'owner'})).bytes,70);
  assert.equal((await q.usage({ownerId:'Owner'})).bytes,0);
  await q.release({ownerId:'owner',objectId:id});
  await q.release({ownerId:'owner',objectId:id});
  assert.equal((await q.usage({ownerId:'owner'})).bytes,40);
  const page=await q.listEntries({ownerId:'owner',limit:1});
  assert.equal(page.done,true);assert.equal(page.entries.length,1);assert.equal(page.entries[0].state,'reserved');assert.equal(page.entries[0].sizeBytes,40);
 }finally{await pool.end();}
});

import {createPostgresMediaMaintenanceBarrier} from '../packages/media-core/postgres-maintenance-barrier.js';
test('independent PostgreSQL sessions exclude maintenance and mutations',async()=>{
 const pool=new pg.Pool({connectionString:process.env.TEST_PG_URL,max:5});
 const a=createPostgresMediaMaintenanceBarrier(pool),b=createPostgresMediaMaintenanceBarrier(pool),id='barrier-'+randomUUID();
 try{
  await a.withMutation(id,async lease=>{
   assert.equal(await lease.assertHeld(),true);
   await b.withMutation(id,async()=>true);
   await assert.rejects(b.withMaintenance(id,()=>assert.fail()),{code:'MEDIA_MAINTENANCE_BUSY'});
  });
  await a.withMaintenance(id,async()=>{
   await assert.rejects(b.withMutation(id,()=>assert.fail()),{code:'MEDIA_MAINTENANCE_BUSY'});
   await b.withMutation(id+'-other',()=>true);
  });
  await assert.rejects(a.withMaintenance(id,()=>{throw Error('synthetic failure');}),/synthetic failure/);
  assert.equal(await b.withMutation(id,()=>true),true);
 }finally{await pool.end();}
});

import {execFile,spawn} from 'node:child_process';
import {once} from 'node:events';
import {promisify} from 'node:util';
test('postgres Node and PHP share maintenance lock namespace',async()=>{
 const url=new URL(process.env.TEST_PG_URL); const pool=new pg.Pool({connectionString:process.env.TEST_PG_URL,max:4});
 const barrier=createPostgresMediaMaintenanceBarrier(pool),id='interop-'+randomUUID();
 const env={...process.env,BARRIER_DSN:`pgsql:host=${url.hostname};port=${url.port||5432};dbname=${url.pathname.slice(1)}`,BARRIER_USER:decodeURIComponent(url.username),BARRIER_PASSWORD:decodeURIComponent(url.password),BARRIER_APP:id};
 const php=async()=> (await promisify(execFile)('php',['-r',String.raw`require 'php/media-core/src/PdoMediaMaintenanceBarrier.php'; $b=new SharedPlatform\Media\PdoMediaMaintenanceBarrier(fn()=>new PDO(getenv('BARRIER_DSN'),getenv('BARRIER_USER'),getenv('BARRIER_PASSWORD'))); try{$b->withMutation(getenv('BARRIER_APP'),fn()=>print('entered'));}catch(RuntimeException $e){if(!str_contains($e->getMessage(),'busy'))throw $e;echo 'busy';}`],{env,timeout:10000})).stdout;
 try{
  await barrier.withMaintenance(id,async()=>assert.equal(await php(),'busy'));
  assert.equal(await php(),'entered');
  const child=spawn('php',['-r',String.raw`require 'php/media-core/src/PdoMediaMaintenanceBarrier.php'; $b=new SharedPlatform\Media\PdoMediaMaintenanceBarrier(fn()=>new PDO(getenv('BARRIER_DSN'),getenv('BARRIER_USER'),getenv('BARRIER_PASSWORD'))); $b->withMaintenance(getenv('BARRIER_APP'),function(){echo "ready\n";flush();if(fgets(STDIN)===false)throw new RuntimeException('Missing release');});`],{env,stdio:['pipe','pipe','inherit']});
  const exited=once(child,'exit');
  try{
   const ready=await Promise.race([once(child.stdout,'data').then(([v])=>v.toString()),exited.then(()=>{throw Error('PHP exited before ready');})]);
   assert.equal(ready.trim(),'ready');
   await assert.rejects(barrier.withMutation(id,()=>assert.fail()),{code:'MEDIA_MAINTENANCE_BUSY'});
   child.stdin.end('release\n');
   const [code]=await exited;assert.equal(code,0);
   assert.equal(await barrier.withMutation(id,()=>true),true);
  }finally{if(child.exitCode===null){child.kill();await exited;}}
 }finally{await pool.end();}
});

test('postgres lost maintenance session cannot report success',async()=>{
 const pool=new pg.Pool({connectionString:process.env.TEST_PG_URL,max:4});
 const id='loss-'+randomUUID();let connection;
 const wrapped={connect:async()=>{connection=await pool.connect();return connection;}};
 const barrier=createPostgresMediaMaintenanceBarrier(wrapped);
 try{
  await assert.rejects(barrier.withMaintenance(id,async lease=>{
   assert.equal(await lease.assertHeld(),true);
   await connection.end();
   return 'must not succeed';
  }));
  const fresh=createPostgresMediaMaintenanceBarrier(pool);
  assert.equal(await fresh.withMutation(id,()=>true),true);
 }finally{await pool.end();}
});
