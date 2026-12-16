import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomBytes,randomUUID} from 'node:crypto';
import pg from 'pg';
import {createPostgresAccountStore} from '../packages/auth-core/postgres-account-store.js';
import {createPostgresSessionStore} from '../packages/auth-core/postgres-store.js';
import {createAccountRegistration} from '../packages/auth-core/accounts.js';
import {createPasswordLogin} from '../packages/auth-core/password-login.js';
import {createPasswordReset} from '../packages/auth-core/password-reset.js';
import {createExternalIdentityService} from '../packages/auth-core/external-identities.js';
import {createProfileService} from '../packages/auth-core/profile.js';
import {sessionTokenDigest} from '../packages/auth-core/index.js';

test('PostgreSQL account, provider, invitation, consent and encrypted profile persistence',async()=>{
  if(!process.env.TEST_PG_URL)throw Error('TEST_PG_URL required');
  const pool=new pg.Pool({connectionString:process.env.TEST_PG_URL});
  try{
    const sessionSql=await readFile(new URL('../database/postgresql/001_sessions.sql',import.meta.url),'utf8');
    const accountSql=await readFile(new URL('../database/postgresql/002_accounts_profiles.sql',import.meta.url),'utf8');
    await pool.query(sessionSql);
    await pool.query(accountSql);
    const store=createPostgresAccountStore(pool),sessionStore=createPostgresSessionStore(pool);
    const app='it-'+randomUUID(),login='teacher'+randomBytes(3).toString('hex');
    const registration=createAccountRegistration({store,applicationId:app,policy:{mode:'open',allowAdminCreation:true}});
    const pass='Synthetic integration passphrase 2026';
    const created=await registration.register({login,password:pass,displayName:'Teacher alias'},{channel:'self'});
    assert.equal(created.created,true);
    assert.equal(created.account.status,'pending');
    assert.equal((await store.findByLogin(app,login)).status,'pending');
    assert.equal((await registration.register({login:login.toUpperCase(),password:pass},{channel:'self'})).created,false);

    const auth=createPasswordLogin({store,applicationId:app,ttlSeconds:3600});
    assert.equal(await auth.activate(created.account.subjectId,{administratorAuthorized:true}),true);
    const signedIn=await auth.login({login,password:pass});
    assert.equal(signedIn.authenticated,true);
    assert.equal((await createPostgresSessionStore(pool).find(app,sessionTokenDigest(signedIn.token))).subjectId,created.account.subjectId);

    const reset=createPasswordReset({store,applicationId:app,ttlSeconds:600});
    const resetToken=await reset.issue(created.account.subjectId,{recoveryAuthorized:true});
    assert.ok(resetToken?.token);
    assert.deepEqual(await reset.redeem({token:resetToken.token,newPassword:'Another synthetic integration passphrase'}),{reset:true});
    assert.equal(await sessionStore.find(app,sessionTokenDigest(signedIn.token)),null);

    const identities=createExternalIdentityService({store,applicationId:app,providers:['yandex','vk','google','apple']});
    const linkContext={authenticatedSubjectId:created.account.subjectId,sessionVerified:true,reauthenticated:true,confirmed:true};
    assert.deepEqual(await identities.link('yandex','provider-subject-1',linkContext),{linked:true});
    assert.deepEqual(await identities.resolve('yandex','provider-subject-1'),{subjectId:created.account.subjectId});
    assert.deepEqual(await identities.link('yandex','provider-subject-1',{...linkContext,authenticatedSubjectId:'other-user'}),{linked:false});

    const encryptionKey=Buffer.alloc(32,0x21),lookupKey=Buffer.alloc(32,0x42);
    const profiles=createProfileService({store,applicationId:app,activeKeyId:'k1',getEncryptionKey:id=>id==='k1'?encryptionKey:null,lookupKey,allowedFields:['firstName','lastName','middleName','birthDate']});
    await profiles.saveProfile(created.account.subjectId,{firstName:'Synthetic',lastName:'Teacher',birthDate:'1990-02-28'});
    assert.deepEqual(await profiles.getProfile(created.account.subjectId),{firstName:'Synthetic',lastName:'Teacher',birthDate:'1990-02-28'});
    const rawProfile=(await pool.query('SELECT profile_envelope::text AS value FROM shared_auth_profiles WHERE application_id=$1 AND subject_id=$2',[app,created.account.subjectId])).rows[0].value;
    assert.equal(rawProfile.includes('Synthetic'),false);
    const contact=await profiles.setContact(created.account.subjectId,'email','teacher@example.test',{isPrimary:true});
    assert.equal(contact.saved,true);
    assert.equal(await profiles.findVerifiedContact('email','teacher@example.test'),null);
    assert.equal(await profiles.markContactVerified(created.account.subjectId,contact.contactId,{verificationAuthorized:true}),true);
    assert.deepEqual(await profiles.findVerifiedContact('email','TEACHER@example.test'),{subjectId:created.account.subjectId,contactId:contact.contactId});
    const rawContact=(await pool.query('SELECT contact_envelope::text AS value FROM shared_auth_contacts WHERE application_id=$1 AND contact_id=$2',[app,contact.contactId])).rows[0].value;
    assert.equal(rawContact.includes('teacher@example.test'),false);
    assert.equal(await store.recordConsent({applicationId:app,subjectId:created.account.subjectId,purpose:'privacy',documentVersion:'1.0',acceptedAt:Math.floor(Date.now()/1000)}),true);
    assert.equal(await store.withdrawConsent({applicationId:app,subjectId:created.account.subjectId,purpose:'privacy',documentVersion:'1.0',withdrawnAt:Math.floor(Date.now()/1000)}),true);

    const invitationToken=randomBytes(32).toString('hex'),digest=sessionTokenDigest(invitationToken),now=Math.floor(Date.now()/1000);
    await pool.query('INSERT INTO shared_auth_invitations(application_id,digest,created_at,expires_at) VALUES($1,$2,$3,$4)',[app,digest,now,now+600]);
    const invited=createAccountRegistration({store,applicationId:app,policy:{mode:'invitation',allowAdminCreation:true}});
    const inviteAccount=await invited.register({login:'invite'+randomBytes(3).toString('hex'),password:pass,invitationToken},{channel:'self'});
    assert.equal(inviteAccount.created,true);
    const replay=await invited.register({login:'replay'+randomBytes(3).toString('hex'),password:pass,invitationToken},{channel:'self'});
    assert.equal(replay.created,false);

    const socialSubject='social-'+randomUUID();
    assert.equal(await store.create({applicationId:app,subjectId:socialSubject,login:null,displayName:null,passwordHash:null,status:'active'},{}),true);
    assert.equal(await identities.link('vk','social-only-1',{...linkContext,authenticatedSubjectId:socialSubject}).then(x=>x.linked),true);
    assert.equal(await identities.unlink('vk','social-only-1',{...linkContext,authenticatedSubjectId:socialSubject}).then(x=>x.unlinked),false);
    assert.equal(await identities.link('google','social-only-2',{...linkContext,authenticatedSubjectId:socialSubject}).then(x=>x.linked),true);
    assert.equal(await identities.unlink('vk','social-only-1',{...linkContext,authenticatedSubjectId:socialSubject}).then(x=>x.unlinked),true);
  }finally{await pool.end();}
});
