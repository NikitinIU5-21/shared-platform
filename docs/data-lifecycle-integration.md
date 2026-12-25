# Data Lifecycle integration checklist

This is a targeted source review of the shared primitives, not an independent security audit or production certification.

## Required integration

- Apply migrations for each installed module, in dependency order. For lifecycle + cleanup + archives + holds + orchestrator apply 001/002 and related contact/bot/queue/media migrations, then 010–016 in order (notification history/preferences and media use separate migrations with overlapping numbers; use filenames, not just numbers).
- Updated lifecycle erasure requires both 015_auth_holds and 016_deletion_orchestrator. Without a persisted orchestration row, legacy lifecycle usage still relies on its mandatory host canErase callback. Once a progress row exists, incomplete progress now blocks erasure inside the same account-lock transaction, even if the host callback mistakenly returns true. This does not substitute for live verifiers and legal checks.
- Use app-scoped database credentials and secrets, distinct encryption and lookup keys; keep historical keys until retained records are removed or rotated. Never trust a client-supplied subject or owner digest. No central runtime.
- Freeze using lifecycle.beginDeletion. Stop new writes and delivery, drain in-flight requests and workers. Account store contact verification/deletion and consent acceptance now lock the account before mutation. New consent acceptance is allowed for pending/active only; withdrawal remains permitted for disabled accounts. Host code must honor the same barrier; raw SQL, external stores and privileged administrators are outside the guarantee.
- Run the versioned orchestrator periodically with bounded idempotent handlers. External operations must fence or serialize workers because leases cannot stop an expired worker. Stable step idempotency keys are not unique batch IDs. Finalize only after every live verifier and legal gate returns strict true. Do not retry destructive operations blindly on a policy error.
- Keep legal holds separately authorized and log the reason and release in restricted audit storage. Account holds do not freeze all child data or prevent consent withdrawal. Media and notification holds are separate. Check retention before any cleanup.
- Export archives require recent reauthorization, owner scope, TLS, no-store responses and safe attachment delivery. Streaming HTTP must abort on missing or corrupt chunks; bytes already delivered cannot be recalled. No global snapshot of arbitrary product data.
- Schedule expiry pruning, backup retention, key rotation and restore exercises; reconcile orphans, historical owner HMACs, ownerless jobs, logs and external databases. Record completion outside the deleted account only where required, with minimal data.

## Review result

Verified source paths for account freeze, session revocation, progress settlement and final erase; direct media deletion and batch media cleanup; terminal notification holds and retention; archive access and expiry. Strengthened the two identified transaction boundaries above. Remaining host-specific risks: durable cross-service write/dispatch barrier, external worker fencing, product cleanup completeness, scheduler, HTTP integration, backup/restore and independent security testing. No application changes or production migration in this review.

## Consent Core integration gate (2026-12-25, issue #155)
Migration 036 adds shared_consent_events without an account FK. Existing Auth lifecycle consent protections do not automatically cover this new table. Include subject-scoped consent history in export; preserve immutable document versions independently. Before deletion determine legal retention of evidence, freeze new acceptance using the account barrier, and implement bounded app/subject-scoped cleanup with live verification. Withdrawal is distinct from erasure and must remain available through an authorized process. Do not silently erase evidence under legal hold or leave identifiable orphan events. Inventory backups and restore paths. MyVocalDiary must not enable final erasure until these handlers and concurrent write tests pass.
