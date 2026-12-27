# CRM Core — initial contract

Status: v0.1 release candidate, not approved for production. Issue #144; first consumer MyVocalDiary #142.

## Boundaries
CRM owns contacts, organizations, assignments, pipelines, activities, tags and tasks. Auth owns accounts and credentials; Calendar owns bookings and recurrence; Billing owns monetary records and entitlements. No central service. Each application owns its database and configuration.

## Entities
Every record has applicationId and workspaceId; identifiers are opaque, immutable and scoped. A workspace represents a solo professional or organization, not an authentication role.
- Contact: id, displayName, status (active/archived), optional verified account link, revision, createdAt, updatedAt.
- ContactPoint: contactId, kind, encrypted value, verification state; no plaintext in audit.
- Assignment: contactId, staff accountId, role; many-to-many.
- Pipeline and Stage: configurable names, stable IDs, ordering; Deal references contact and stage.
- Activity: contactId, actorId, type, timestamp, optional protected notes.
- Task: assigneeId, contactId, dueAt, status, revision.
- Tag: workspace-scoped label; contact-tag relation.

## Initial service contract
createContact, getContact, updateContact, archiveContact, listContacts. Server supplies trusted application/workspace/actor context. Explicit authorization on every operation; deny by default. Storage adapters must enforce scope, unique identifiers and optimistic concurrency. List uses bounded cursor pagination and deterministic ordering. Archive is not physical deletion. Account linking requires separate verified authorization, never automatic matching by phone/email.

## Safety
Audit mutations with actor, operation, scoped record ID and outcome; no contact details in logs. Durable adapters must atomically persist mutation and audit/outbox or fail closed. Use Security Core for protected fields. No automatic deletion or cross-workspace search. Retention and export require separate authorization and hold checks. Notification integration via scoped event/outbox, not direct delivery inside transaction.

## Delivery sequence
1. Node contract and in-memory synthetic fixture, scope and concurrency tests.
2. PostgreSQL/MySQL migrations after checking existing open PR migration numbers; PHP parity.
3. Account links, assignments, pipelines, tasks and activities.
4. Integration with Calendar/Billing and backup coverage.
5. Independent consumer installation and final CI.

No real data, deployment, external services or production approval. In-memory adapter is not production storage. Exact APIs and schema remain subject to review.

## Historical implementation progress (superseded by current status below)
Node contact service and synthetic memory adapter implemented; lifecycle tests written, CI not yet verified. Private workspace package @nikitiniu5-21/crm-core declared. Draft PostgreSQL and MySQL contact schemas live under packages/crm-core/schema; not numbered migrations and not applied. SQL adapters must enforce scoped queries, revision CAS, UTC timestamps, and transactional audit before production use. Display names are currently plaintext; protected field storage and retention are pending.

## Protected contact points — next contract
Contact points use opaque UUIDs, kind (email, phone, telegram, other), verification state and revision. Encrypt values using Security Core envelope with applicationId, ownerId=workspaceId, objectId=contactPointId; keys must be dedicated to CRM contact points. Bind contact association through scoped foreign keys and immutable association; authorize before decrypt. No plaintext in audit, indexes or error messages. Exact-match search is deferred until a separate keyed index and rotation contract is reviewed. Verification is not inferred from user input. No automatic account linking. Contact display names remain unprotected in current draft and must be addressed before real data.

## Adapter status
Node PostgreSQL integration passed CI 51042620430; subsequent MySQL, PHP PDO and Node/PHP wire tests are written and wired into CI but not yet verified. PR #145 remains draft. No numbered migrations or deployment.

## Protected contact persistence checkpoint

Node.js PostgreSQL/MySQL adapters and PHP PDO service/store are implemented. CI run 51099896224 at de91b6127ad439bd648fdc03d788331269e4d3a1 completed all five jobs successfully. Shared-schema test files execute sequentially to avoid concurrent DDL races; concurrent mutation checks remain enabled. This is synthetic test evidence, not production approval. Remaining: cross-runtime protected persistence, scoped key lifecycle, account linking, assignments, pipelines, activities, tasks, package exports and release review.

## Current draft inventory and release gates

The branch now contains Node PostgreSQL/MySQL and PHP PDO adapters for contacts, protected contact points, account links, assignments, pipelines/deals, activities, tasks and reminder ledgers. Node tag service and SQL tag schemas are also present. This inventory records source presence, not verified feature completeness or current CI success.

Before release: verify the current head CI (including database and cross-runtime tests), review tag parity, protect contact display names, review key lifecycle and audit permissions, and review numbered migrations and consumer installation. Calendar/Billing integration and backup coverage remain separate gates. No production deployment or real data is authorized.

## Display-name protection release gate

The contact-point codec accepts displayName and has synthetic scope/confidentiality regression coverage. This does not protect the existing crm_contacts.display_name column: Node and PHP contact services still pass plaintext to their stores. Before real-data use, implement a versioned encrypted representation with sufficient column capacity in both databases, bind the envelope to application/workspace/contact and field, authorize before decryption, preserve atomic revision/audit semantics, and verify Node/PHP interoperability and raw database confidentiality. Do not silently fall back to plaintext on key or envelope failure. Migration of existing data requires a separately reviewed plan; no migration is authorized here.

## Current v0.1 acceptance status
CI 51332870443 succeeded at cb186146b2ef45676bba46ffb8239da4657871a9. Node and PHP protected display-name codecs and store decorators are implemented, with cross-runtime and SQL confidentiality tests. Production contact factories require protection dependencies; legacy factories remain available for synthetic use only. SQL expansion migrations and bounded CAS migration primitives exist but must not be applied to real data. Transactional maintenance adapters exist for Node PostgreSQL/MySQL; full writer coverage, PHP parity, exclusive migration integration, key lifecycle and consumer installation remain unverified. Tags are foundation only, not full cross-runtime persistence. Historical checkpoints above are not current status. See crm-v0.1-release-scope.md for deferred work. Calendar and Billing baselines remain required before the platform release. No production deployment authorized.


## PHP/MySQL consumer integration checkpoint

PHP contact lifecycle now supports restoring an archived contact using the expected revision. The restore is audited as contact.restore; stale revisions and wrong lifecycle state fail closed. The PHP MySQL Maintenance Barrier uses the same PDO connection and transaction as PdoContactStore, so contact persistence and audit participate in one barrier-owned transaction. Synthetic database tests cover protected display-name persistence, archive/restore lifecycle, stale restore rejection, and rollback of a write when the barrier callback fails. This is not yet a production-ready migration: scope-row provisioning, PostgreSQL PHP parity, and complete writer participation remain release gates. MySQL schema migrations 038_crm_core.sql and 039_maintenance_barrier_scope.sql are now numbered and exercised by the synthetic database test; they have not been applied to any live database.


### Transaction-bound display-name migration checkpoint

Node and PHP now have bounded data-only exclusive-transaction migration runners; see `maintenance-barrier-contract.md`. A batch uses the single lease-owned database connection for scoped reads, verification, CAS updates and audit, including archived contacts. Tests for both database engines exercise denied/contended maintenance, cursor resume/idempotency and audit-failure rollback. The legacy primitive alone is not a production runner. DDL, restore/cutover and consumer release gates remain open; no production migration was executed.
