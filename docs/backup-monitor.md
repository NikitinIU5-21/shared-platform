# Backup monitoring and operator notifications

Apply PostgreSQL migration 035 after the backup catalog, spool, delivery, schedule and retention migrations. Configure one monitor per application/environment with a trusted operator destination and a Notification Core queue bound to that application.

```js
import {createPostgresBackupMonitor} from '@nikitiniu5-21/backup-core/postgres-monitor';

const monitor = createPostgresBackupMonitor({
  pool, applicationId, environment, authorize, queue,
  label: 'Example / production', channel: 'email', destination: operatorEmail,
  graceSeconds: 900, maxPendingSeconds: 3600, retryThreshold: 3
});
const health = await monitor.observe({actor});
const handoff = await monitor.dispatch({actor});
```

Schedule observation and dispatch independently on the host. Authorize backup_health_observe and backup_health_dispatch separately. The examples use the configurable defaults. Use expectEnabled=false to suppress missing or intentionally disabled schedule warnings. Enabled schedules remain monitored. Grace applies to an overdue tick or expired capture lease. Active attempts do not count as failures. Pending delivery age uses the catalog update time and unfinished retention age uses its start time. Long transfers may need a higher threshold. Successful delivery progress increments job attempts, so only chunk and capture retries trigger attempt warnings.

Each issue-set change inserts a durable event in the same transaction as the health update. Initial clear and unchanged observations are silent. A return to clear creates a recovery message. Check shared_backup_health.checked_at externally to detect a stalled monitor. No database-backed observer can report its own database outage through that database. Clear does not certify restorability.

Dispatch hands one oldest event to the encrypted queue per call. Status is idle, busy or queued. Run the existing notification worker separately and inspect delivery failures there. Keep queue calls bounded and provide a separate connection pool for queue operations or sufficient spare capacity. Keep the queue idempotency records longer than the longest expected replay window. Events use the current trusted destination at dispatch time. Never include secrets in the label. Messages contain a timestamp and Russian issue descriptions. No paths, dump contents or exception strings are collected. Monitor the pending outbox during outages.

The integration test follows the notification and retention suites in CI and uses a disposable PostgreSQL queue without contacting providers.
