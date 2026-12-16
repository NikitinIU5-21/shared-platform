import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createProfileService} from '@nikitiniu5-21/auth-core/profile';
const key=Buffer.alloc(32,7),lookupKey=Buffer.alloc(32,9);
function fixture(app='app'){
  const profiles=new Map(),contacts=new Map();
  const store={
    async getProfile(a,s){return profiles.get(a+':'+s)??null;},
    async putProfile(r){profiles.set(r.applicationId+':'+r.subjectId,{schemaVersion:r.schemaVersion,envelope:r.envelope,updatedAt:r.updatedAt});return true;},
    async findContact(a,c,d,verifiedOnly=false){const r=contacts.get(a+':'+c+':'+d);return r&&(!verifiedOnly||r.verifiedAt!==null)?r:null;},
    async listContacts(a,s){return [...contacts.values()].filter(r=>r.applicationId===a&&r.subjectId===s);},
    async putContact(r){contacts.set(r.applicationId+':'+r.channel+':'+r.lookupDigest,r);return true;},
    async markContactVerified(a,s,id,t){const r=[...contacts.values()].find(x=>x.applicationId===a&&x.subjectId===s&&x.contactId===id);if(!r||r.verifiedAt!==null)return false;r.verifiedAt=t;return true;},
    async deleteContact(a,s,id){for(const [k,r] of contacts)if(r.applicationId===a&&r.subjectId===s&&r.contactId===id){contacts.delete(k);return true;}return false;}
  };
  return {service:createProfileService({store,applicationId:app,activeKeyId:'k1',getEncryptionKey:id=>id==='k1'?key:null,lookupKey,requiredFields:[]}),profiles,contacts};
}
test('profile is encrypted and app scoped; schema policy rejects disabled fields',async()=>{
  const a=fixture('app-a'),b=fixture('app-b');
  assert.deepEqual(await a.service.saveProfile('u1',{firstName:'Анна',lastName:'Тестова',birthDate:'1990-02-28'}),{saved:true});
  assert.deepEqual(await a.service.getProfile('u1'),{firstName:'Анна',lastName:'Тестова',birthDate:'1990-02-28'});
  assert.deepEqual(await b.service.getProfile('u1'),{});
  assert.equal(JSON.stringify([...a.profiles.values()]).includes('Анна'),false);
  await assert.rejects(a.service.saveProfile('u1',{email:'private@example.test'}));
  await assert.rejects(a.service.saveProfile('u1',{birthDate:'1990-02-30'}));
});
test('contact endpoints are encrypted, HMAC-indexed and require trusted verification',async()=>{
  const {service,contacts}=fixture();
  const saved=await service.setContact('u1','email','User@example.test',{isPrimary:true});
  assert.equal(saved.saved,true);
  const row=[...contacts.values()][0];
  assert.equal(row.lookupDigest.length,64);
  assert.equal(JSON.stringify(row).includes('user@example.test'),false);
  assert.equal(await service.findVerifiedContact('email','user@example.test'),null);
  assert.equal(await service.markContactVerified('u1',saved.contactId,{verificationAuthorized:false}),false);
  assert.equal(await service.markContactVerified('u1',saved.contactId,{verificationAuthorized:true}),true);
  assert.deepEqual(await service.findVerifiedContact('email','USER@example.test'),{subjectId:'u1',contactId:saved.contactId});
  assert.deepEqual(await service.getVerifiedContact('email','USER@example.test'),{subjectId:'u1',contactId:saved.contactId,channel:'email',value:'user@example.test'});
  assert.equal((await service.listContacts('u1'))[0].value,'user@example.test');
});
test('phone normalization and messenger endpoints',async()=>{
  const {service}=fixture();
  assert.equal((await service.setContact('u1','phone','+1 (202) 555-0100')).saved,true);
  assert.equal((await service.setContact('u1','telegram','@VocalTeacher')).saved,true);
  assert.equal((await service.setContact('u1','max','max-user-123')).saved,true);
  await assert.rejects(service.setContact('u1','phone','2025550100'));
});
