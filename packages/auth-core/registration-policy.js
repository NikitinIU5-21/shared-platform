// Pure policy evaluation. All context values must come from trusted server-side checks.
export function evaluateRegistration(policy, context) {
  const deny = reason => ({allowed:false,reason});
  const allow = reason => ({allowed:true,reason});
  if (!policy || !['open','invitation','closed'].includes(policy.mode) ||
      typeof policy.allowAdminCreation !== 'boolean') return deny('invalid_policy');
  if (!context || !['self','administrator'].includes(context.channel)) return deny('invalid_channel');
  if (context.channel === 'administrator') {
    return policy.allowAdminCreation && context.administratorAuthorized === true
      ? allow('administrator') : deny('administrator_denied');
  }
  if (policy.mode === 'open') return allow('open');
  if (policy.mode === 'closed') return deny('closed');
  return context.invitationVerified === true ? allow('invitation') : deny('invitation_required');
}
