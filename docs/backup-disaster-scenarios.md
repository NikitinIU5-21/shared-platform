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
