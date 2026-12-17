# Shared key dependency review and deployment checklist

Node createKeyDependencyReview and PHP KeyDependencyReview combine the existing shared-envelope diagnostic and six-domain HMAC metadata diagnostic. Trusted host readers must bind the same candidate key material, application/environment/purpose, SQL and media campaign IDs and uninterrupted maintenance fence. A trusted bot roster supplies {complete, telegram, max}, with at most 100 unique IDs per channel. Empty rosters are accepted only as host assertions, not proof of no bots. The host must enumerate deployed and historical bots, not just registered rotation rows. Larger rosters require a separate reviewed inventory. No central service.

The report contains only allowlisted envelope blockers, domain status counts and fixed remaining checks. Active/dependent tags, unknown/unregistered states, incomplete rosters and failed or malformed evidence remain blockers. Historical tags are not proof of safety. No raw tags, keys, bot IDs or reader error text are returned. The review does not acquire a lock or run a scan itself. Authorization and fence are checked before and after each reader. The reader contract is trusted; never pass client reports to it. Even an empty blockers list is not a retirement decision; retirementAuthorized is always false.

## Required at deployment

- Bind per-application stores, secret directories, runtime generation fences and maintenance authorization; identify every consumer and cross-domain reuse of key material.
- Validate HMAC digests from authoritative original values where recoverable; verify replay/idempotency and legacy states separately. Enumerate historical and unregistered bots and other secret types.
- Inspect application-specific data stores, replicas, external providers and all historical backups.
- Perform actual isolated application-data restore with retained keys and confirm the candidate is not required for mandated backup recovery.
- Drain stale processes and maintain uninterrupted write/dispatch fencing. Record durable operator authorization and audit evidence. Review independent security findings before any logical retirement.
- Keep physical destruction out of the automated workflow.

This closes the shared diagnostic composition milestone, not complete dependency verification. Production migration, application adapters, actual disaster recovery and independent security audit remain open. No production changes.
