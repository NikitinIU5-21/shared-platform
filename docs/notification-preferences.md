# Notification preferences

Apply 009_notification_preferences.sql for the application's own database after queue/history migrations. No centralized service is required. Each application and environment uses its own lookup key; use the same application ID and 32-byte lookup key as its notification queue.

Settings are independently editable booleans: channel:email, channel:phone (SMS), channel:telegram, channel:max, channel:webpush, kind:reminder and kind:system. Both the channel and category must be enabled for an ordinary queued message. Missing settings default to false; an application may explicitly configure defaultEnabled=true only when appropriate for its authorization/consent policy. An ordinary message without a trusted owner is suppressed even when defaults are enabled. The queue's existing owner HMAC is used, not a plaintext identifier. It is pseudonymous personal data.

Node.js:
```js
import {createNotificationPreferences,createPostgresNotificationPreferenceStore} from '@nikitiniu5-21/notification-core/preferences';
const preferences=createNotificationPreferences({store:createPostgresNotificationPreferenceStore(pool),applicationId,lookupKey});
await preferences.set({ownerId:authenticatedSubject,key:'channel:email',enabled:true});
await preferences.set({ownerId:authenticatedSubject,key:'kind:reminder',enabled:true});
const settings=await preferences.get(authenticatedSubject);
const worker=createNotificationWorker({queue,transports,preferences});
```

PHP (MySQL native PDO):
```php
$preferences=new NotificationPreferences(new PdoNotificationPreferenceStore($pdo),$applicationId,$lookupKey);
$preferences->set($authenticatedSubject,'channel:email',true);
$preferences->set($authenticatedSubject,'kind:reminder',true);
$settings=$preferences->get($authenticatedSubject);
$worker=new NotificationWorker($queue,$transports,$preferences);
```

The host must derive ownerId from authenticated/authorized application context, not a client-provided arbitrary ID. It must also check current account status, verified recipient/channel binding and business/legal authorization. Preferences are not proof of consent or authorization. Queued password_changed security notices bypass preferences, but still require a configured transport and applicable host authorization; reset and verification secrets remain direct-only.

An installed preferences service checks the database on every ordinary dispatch, including retries. Disabled settings cause a terminal failure with preferences_disabled; a preferences store failure prevents provider calls and requests a bounded retry with preferences_unavailable. A subsequent opt-in does not resurrect a failed job. A provider request already in flight cannot be recalled; a setting can also change in the small interval between the check and the provider call. No database lock is held during the provider request. Without a configured preferences service, the previous worker behavior is unchanged.

Settings are scoped by application and owner digest. Single-key updates are atomic upserts. The application owns the settings HTTP endpoints, UI, authenticated access, account-deletion cleanup and retention policy; do not expose this service directly to clients.
