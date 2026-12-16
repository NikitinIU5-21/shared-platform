import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createExternalIdentityService} from '@nikitiniu5-21/auth-core/external-identities';
function fixture(){
  const accounts=new Map([
    ['user-1',{status:'active',password:true}],['user-2',{status:'active',password:false}],['disabled',{status:'disabled',password:true}]
  ]);
  const links=new Map();
  const key=(app,p,sub)=>JSON.stringify([app,p,sub]);
  const service=createExternalIdentityService({applicationId:'app',providers:['yandex','vk','google','apple'],store:{
    async find(app,p,sub){const r=links.get(key(app,p,sub));const a=r&&accounts.get(r.subjectId);return r?{applicationId:app,provider:p,providerSubject:sub,subjectId:r.subjectId,accountStatus:a?.status}:null;},
    async link(r){
      if(accounts.get(r.subjectId)?.status!=='active')return false;
      const k=key(r.applicationId,r.provider,r.providerSubject),existing=links.get(k);
      if(existing)return existing.subjectId===r.subjectId;
      if([...links.values()].some(x=>x.applicationId===r.applicationId&&x.provider===r.provider&&x.subjectId===r.subjectId))return false;
      links.set(k,{...r});return true;
    },
    async unlink(r){
      const k=key(r.applicationId,r.provider,r.providerSubject),existing=links.get(k);
      if(!existing||existing.subjectId!==r.subjectId||accounts.get(r.subjectId)?.status!=='active')return false;
      const a=accounts.get(r.subjectId),others=[...links.values()].filter(x=>x.applicationId===r.applicationId&&x.subjectId===r.subjectId&&!(x.provider===r.provider&&x.providerSubject===r.providerSubject));
      if(!a.password&&others.length===0)return false;
      links.delete(k);return true;
    }
  }});
  return {service,links};
}
const good={authenticatedSubjectId:'user-1',sessionVerified:true,reauthenticated:true,confirmed:true};
test('explicit authenticated linking and provider resolution are app scoped',async()=>{
  const {service}=fixture();
  assert.deepEqual(await service.link('yandex','psuid-1',{...good,confirmed:false}),{linked:false});
  assert.deepEqual(await service.link('yandex','psuid-1',good),{linked:true});
  assert.deepEqual(await service.resolve('yandex','psuid-1'),{subjectId:'user-1'});
  assert.equal(await service.resolve('Yandex','psuid-1'),null);
  assert.equal(await service.resolve('unknown','psuid-1'),null);
  assert.deepEqual(await service.resolve('vk','psuid-1'),null);
});
test('never links one provider identity to two accounts or multiple identities from same provider',async()=>{
  const {service}=fixture();
  assert.deepEqual(await service.link('vk','123',good),{linked:true});
  assert.deepEqual(await service.link('vk','123',{...good,authenticatedSubjectId:'user-2'}),{linked:false});
  assert.deepEqual(await service.link('vk','456',good),{linked:false});
  assert.deepEqual(await service.resolve('vk','123'),{subjectId:'user-1'});
});
test('disabled accounts cannot resolve or receive links',async()=>{
  const {service}=fixture();
  assert.deepEqual(await service.link('google','sub-1',{...good,authenticatedSubjectId:'disabled'}),{linked:false});
  assert.equal(await service.resolve('google','sub-1'),null);
});
test('unlink requires another login method and reauthentication',async()=>{
  const {service}=fixture();
  const second={authenticatedSubjectId:'user-2',sessionVerified:true,reauthenticated:true,confirmed:true};
  assert.deepEqual(await service.link('vk','only-provider',second),{linked:true});
  assert.deepEqual(await service.unlink('vk','only-provider',second),{unlinked:false});
  assert.deepEqual(await service.link('yandex','second-provider',second),{linked:true});
  assert.deepEqual(await service.unlink('vk','only-provider',{...second,reauthenticated:false}),{unlinked:false});
  assert.deepEqual(await service.unlink('vk','only-provider',second),{unlinked:true});
  assert.deepEqual(await service.resolve('vk','only-provider'),null);
});
test('account with password may unlink final social identity',async()=>{
  const {service}=fixture();
  assert.deepEqual(await service.link('apple','apple-sub',good),{linked:true});
  assert.deepEqual(await service.unlink('apple','apple-sub',good),{unlinked:true});
});
