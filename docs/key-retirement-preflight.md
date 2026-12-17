# Key retirement advisory preflight

The Node and PHP security-core preflight is a fail-closed checklist evaluator, not an inventory scanner, durable authorization, or secret deletion API. Scope is application ID, environment, key purpose and key ID. The trusted host supplies authorization and a fresh, scope-specific inspection result; never take these inputs from a public client. No key bytes are passed or returned.

All six checks must be explicitly true:

- inventoryComplete: enumerate every application store, environment, replica, object version, pending write, job, export, backup and external dependency using the key. Unknown coverage blocks.
- inactiveInAllRuntimes: no current or rollback binary can encrypt, index, sign or otherwise write using this key.
- liveReferencesAbsent: no retained record, object, pending state or valid token needs the key; unknown or corrupt metadata blocks.
- rotationAndReplayComplete: relevant rotation campaign is completed and retained/replayed events cannot require the old key or bypass deduplication.
- backupsRecoverableWithoutKey: all backups within retention, snapshots, disaster recovery and legal holds can actually be restored without it, demonstrated by an isolated restore drill; otherwise retain the key.
- maintenanceFenceActive: host has fenced all writers, workers, direct SQL and deployments and will maintain this barrier across any separate retirement decision.

Missing evidence, nonboolean values, denied access or unavailable inspection cannot produce readiness. The host must verify evidence under a durable maintenance fence, retain an audit record and independently review the decision immediately before any secret-manager operation. A ready result is point-in-time advisory only and must not be used as a reusable grant. No automatic disable/delete, durable retirement state, concrete store inventory, backup restore verification or provider adapter is included. Prefer retaining restricted decrypt-only keys until all dependencies expire; never destroy a key to work around an incomplete migration.
