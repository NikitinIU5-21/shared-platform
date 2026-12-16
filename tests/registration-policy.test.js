import {test} from 'node:test';
import assert from 'node:assert/strict';
import {evaluateRegistration as evaluate} from '@nikitiniu5-21/auth-core/registration-policy';
const cases = [
  ['open self', {mode:'open',allowAdminCreation:false},{channel:'self'},true,'open'],
  ['closed self', {mode:'closed',allowAdminCreation:true},{channel:'self',invitationVerified:true},false,'closed'],
  ['invite required', {mode:'invitation',allowAdminCreation:true},{channel:'self'},false,'invitation_required'],
  ['invite verified', {mode:'invitation',allowAdminCreation:false},{channel:'self',invitationVerified:true},true,'invitation'],
  ['string invite rejected', {mode:'invitation',allowAdminCreation:true},{channel:'self',invitationVerified:'true'},false,'invitation_required'],
  ['admin authorized', {mode:'closed',allowAdminCreation:true},{channel:'administrator',administratorAuthorized:true},true,'administrator'],
  ['admin disabled', {mode:'open',allowAdminCreation:false},{channel:'administrator',administratorAuthorized:true},false,'administrator_denied'],
  ['admin unverified', {mode:'open',allowAdminCreation:true},{channel:'administrator',administratorAuthorized:1},false,'administrator_denied'],
  ['invalid policy', {mode:'unknown',allowAdminCreation:true},{channel:'administrator',administratorAuthorized:true},false,'invalid_policy'],
  ['missing config', {mode:'open'},{channel:'self'},false,'invalid_policy'],
  ['invalid channel', {mode:'open',allowAdminCreation:true},{channel:'unknown'},false,'invalid_channel']
];
for (const [name,policy,context,allowed,reason] of cases) test(name,()=>assert.deepEqual(evaluate(policy,context),{allowed,reason}));
