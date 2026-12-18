# Scheduled database dumps

Node hosts can return these sources from the trusted [schedule profile resolver](backup-capture-schedules.md). Install compatible PostgreSQL and Oracle MySQL clients in /usr/bin on Linux. Use a separate control database for the queue and catalog.

```js
import {createDatabaseDumpSource} from '@nikitiniu5-21/backup-core/database-dump-source';

const scope = {applicationId:'example',environment:'prod'};
const sources = [
  createDatabaseDumpSource({...scope,kind:'postgresql',database:'app_db',user:'backup',
    credentialFile:'/run/secrets/pgpass',streamId:'1'.repeat(64)}),
  createDatabaseDumpSource({...scope,kind:'mysql',database:'app_db',user:'backup',
    credentialFile:'/run/secrets/backup.cnf',streamId:'2'.repeat(64)})
];
// Bind this array and the destination list to an immutable profileId in the host.
```

Connections use 127.0.0.1 with the engine default port or an explicit port. For remote databases use a trusted authenticated tunnel. Restrict credential files to the service UID (0400 or 0600) and secure parent directories. Use a pgpass record for the exact endpoint and a dedicated MySQL defaults file containing only a [client] password entry. Trust the file contents as deployment configuration. Never accept these files or profiles from end users. Test read permissions for all expected objects including routines and events. Require a role with complete visibility.

The adapter runs fixed commands without a shell. Only stdout goes to the encrypted producer. Child stderr is discarded. Exit failure, empty output, timeout or exceeding maxBytes abort capture. Partial encrypted spool rows can remain until operator cleanup. Default limits per source are 300000 ms and 1 GiB. Keep total capture and staging time below the lease duration. The host still invokes schedule and delivery ticks.

PostgreSQL uses a custom archive for pg_restore. MySQL uses single-transaction SQL with triggers, routines and events, excluding tablespace definitions and GTID purging. Use transactional InnoDB tables and avoid concurrent DDL. Each source has its own snapshot time. Provision roles, grants, definers and infrastructure separately. CI restores decrypted fixture streams into separate disposable databases and checks rows. Operators still need an isolated recovery drill with actual remote objects, keys and application checks.
