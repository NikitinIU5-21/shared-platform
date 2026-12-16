import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {createSessionService} from '../packages/auth-core/sessions.js';
import {createPostgresSessionStore} from '../packages/auth-core/postgres-store.js';

test('PostgreSQL session persistence, isolation, expiry and revocation', async () => {
  // CI disposable database only. Never run on an application database.
  if (!process.env.TEST_PG_URL) throw Error('TEST_PG_URL required');
  const pool = new pg.Pool({connectionString:process.env.TEST_PG_URL});
  try {
    await pool.query(await readFile(new URL('../database/postgresql/001_sessions.sql',import.meta.url),'utf8'));
    const accountTable=await pool.query(\"SELECT to_regclass('public.shared_auth_accounts') IS NOT NULL AS present\");
    if(!accountTable.rows[0].present)await pool.query(await readFile(new URL('../database/postgresql/002_accounts_profiles.sql',import.meta.url),'utf8'));
    await pool.query(\"INSERT INTO shared_auth_accounts(application_id,subject_id,status,created_at,updated_at) VALUES ('app','user''1','active',0,0),('App','user''1','active',0,0),('app','expired','active',0,0) ON CONFLICT(application_id,subject_id) DO UPDATE SET status='active'\");
    let now=1700000000;
    const store=createPostgresSessionStore(pool);
    const make=applicationId=>createSessionService({store:createPostgresSessionStore(pool),applicationId,ttlSeconds:60,now:()=>now});
    const a=make('app'), b=make('App');
    const first=await a.issue("user'1"), second=await a.issue("user'1"), other=await b.issue("user'1");
    assert.equal((await make('app').verify(first.token)).subjectId,"user'1");
    assert.equal(await b.verify(first.token),null);
    const rows=(await pool.query('SELECT * FROM shared_auth_sessions')).rows;
    assert.equal(rows.length,3);
    assert.ok(rows.every(r=>!Object.values(r).includes(first.token)));
    const r=await store.find('app',rows.find(r=>r.application_id==='app').digest);
    await assert.rejects(store.insert(r),e=>e.code==='23505');
    assert.equal(await store.revokeSubject('app',"user'1"),2);
    assert.equal(await a.verify(first.token),null);
    assert.equal(await a.verify(second.token),null);
    assert.ok(await b.verify(other.token));
    const active=await a.issue(\"user'1\");
    await pool.query(\"UPDATE shared_auth_accounts SET status='disabled' WHERE application_id='app' AND subject_id='user''1'\");
    assert.equal(await a.verify(active.token),null);
    await pool.query(\"UPDATE shared_auth_accounts SET status='active' WHERE application_id='app' AND subject_id='user''1'\");
    assert.ok(await a.verify(active.token));
    await a.revoke(active.token);
    const exp=await a.issue('expired');
    now+=60;
    assert.equal(await a.verify(exp.token),null);
    assert.equal(await store.purgeExpired('app',now),1);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM shared_auth_sessions')).rows[0].n,1);
    await b.revoke(other.token);
    assert.equal(await b.verify(other.token),null);
  } finally { await pool.end(); }
});
