# Notification Queue

Durable, encrypted outbox for application notifications. The Node.js and PHP APIs share the PostgreSQL/MySQL schema and AES-256-GCM envelope format.

## Scope

- Channels: email, phone, Telegram and MAX.
- Queue kinds: \`password_changed\`, \`reminder\`, \`system\`.
- Contact verification codes and password-reset/recovery secrets are deliberately excluded. Deliver those through the dedicated immediate verification flow; do not persist them in this queue.
- Payloads (destination, subject and body) are encrypted with Security Core AES-256-GCM. Idempotency and rate-limit keys are HMAC-SHA-256 digests; destinations are not stored in plaintext.
- Idempotency is scoped by \`application_id\`. Reusing a key returns the first job and does not replace its payload.
- A worker claims jobs with a time-limited lease. Expired leases can be reclaimed after a worker crash.
- Rate limits are applied per configured provider scope, channel and recipient. Defaults: email 0 ms, phone 1000 ms, Telegram 1000 ms, MAX 500 ms. Configure values against the provider account's actual limits.
- Retry is opt-in per transport result: return \`{accepted:false,retryable:true,code:'provider_busy',retryAfterSeconds:30}\` only when the provider has definitely rejected the request and a retry is safe. Boolean \`false\`, exceptions and ambiguous timeouts are terminal by default. This prevents accidental duplicate sends after uncertain outcomes.
- Default maximum: five attempts. Retry delays are bounded to 1–3600 seconds. Error codes are short allowlisted-format identifiers; upstream response bodies and secrets are never persisted.
- Delivery is **at least once**, not exactly once. If a provider accepts a message and the worker crashes before acknowledging it, a reclaimed lease can cause a duplicate. Use provider idempotency keys where supported and design messages accordingly.
- The queue records status and a compact error code, not provider response bodies. Use pruneHistory for bounded terminal-job retention; rate-limit rows have a separate application retention policy.

## PostgreSQL / Node.js

Apply \`database/postgresql/006_notification_queue.sql\` after the shared-platform account/profile migrations. Supply a PostgreSQL pool, per-application encryption key resolver and independent 32-byte HMAC lookup key.

\`\`\`js
import {createNotificationService} from '@nikitiniu5-21/notification-core';
import {createNotificationQueue,createNotificationWorker} from '@nikitiniu5-21/notification-core/queue';
import {createPostgresNotificationQueueStore} from '@nikitiniu5-21/notification-core/postgres-queue-store';

const messages=createNotificationService({
  applicationName:'My App', transports:{}, locale:'ru'
});
const queue=createNotificationQueue({
  store:createPostgresNotificationQueueStore(pool),
  applicationId:'my-app',
  activeKeyId:'notification-v1',
  getEncryptionKey:keyId=>keyRing.get(keyId),
  lookupKey:notificationLookupKey,
  providerScopes:{email:'smtp:primary',telegram:'telegram:bot-1',max:'max:bot-1'},
  minIntervalMs:{email:0,phone:1000,telegram:1000,max:500}
});
const prepared=messages.prepare({
  channel:'max',to:'123456789',kind:'reminder',
  data:{title:'Тренировка',body:'Начало через 30 минут'}
});
await queue.enqueue({idempotencyKey:'workout-reminder:session-42',message:prepared});

const worker=createNotificationWorker({queue,transports:{max:maxTransport}});
await worker.runOnce(); // Call repeatedly from a dedicated worker process.
\`\`\`

## MySQL / PHP

Apply \`database/mysql/006_notification_queue.sql\`. The PDO connection must use exception mode and native prepared statements.

\`\`\`php
$queue = new NotificationQueue(
    new PdoNotificationQueueStore($pdo),
    'my-app',
    'notification-v1',
    fn(string $id) => $keyRing->get($id),
    $notificationLookupKey,
    ['email' => 'smtp:primary', 'max' => 'max:bot-1'],
    ['email' => 0, 'max' => 500]
);
$message = $notificationService->prepare([
    'channel' => 'max', 'to' => '123456789',
    'kind' => 'reminder',
    'data' => ['title' => 'Тренировка', 'body' => 'Начало через 30 минут']
]);
$queue->enqueue(['idempotencyKey' => 'workout-reminder:session-42', 'message' => $message]);
$worker = new NotificationWorker($queue, ['max' => $maxTransport]);
$worker->runOnce(); // Run repeatedly from a dedicated worker process.
\`\`\`

For MAX queue jobs, use the binding-aware transport (createMaxBoundTransport in Node.js or MaxTransport::boundCreate in PHP) backed by the application's MAX link store. It checks that the destination still has an active binding immediately before contacting MAX. If bot_stopped has revoked the binding, the transport returns a terminal failure and the queue worker marks the job failed instead of retrying it. A send already in flight when the stop event arrives cannot be recalled.

## Worker and operations

Run a dedicated worker under the application's process supervisor (systemd/container/orchestrator). Poll \`runOnce()\` until no work is available, then sleep briefly; multiple workers may run concurrently. Do not execute provider calls inside an HTTP request or hold a database transaction while sending.

Before dispatch, the host application must check account status, notification consent/preferences, channel binding and any required business authorization. Re-check immediately before sending. On MAX \`bot_stopped\`, revoke the binding in the application and ensure queued jobs for that destination are failed or filtered before dispatch. The queue itself does not own HTTP routes, webhooks, consent UI, secret provisioning, provider credentials or the worker process.

No production migration, live provider request or real message was performed as part of this module.
