# Synthetic disaster scenarios — phase 1

The test suite composes the actual certificate, retention adapter and preservation guard with in-memory dependencies. No external storage, database or physical deletion is used.

| Fault | Expected outcome |
|---|---|
| Evidence database unavailable | Block |
| Active preservation hold | Hold |
| Eligibility denied | Block |
| Certificate expired | Block |
| Signature corrupted | Block |
| Certificate missing | Block |
| Healthy control | Simulated deletion |

The fixture records decisions in an in-memory audit array; this is not durable PostgreSQL audit evidence. The simulated deletion increments a counter only. These tests do not establish transactional concurrency, retirement witness correctness or disaster recovery readiness.

Next phases: real isolated CI database concurrency, replica loss, manifest corruption, encryption-key loss, interrupted restore and retry, durable audit and retirement witness integration.

## Phase 2 — restore faults
The existing real restore composition fixture now also corrupts the stored manifest, withdraws the data key, and retries after restoring dependencies. It asserts empty staging after failures and exact recovered bytes on retry. Primary replica outage and guard interruption are already exercised by this fixture. This is not a process-kill or live database recovery test.

## Phase 3 — PostgreSQL concurrency
Tests exercise recovery versus retention exclusion, duplicate recovery denial, interruption retry and retired backup denial. Durable disaster audit remains pending.
