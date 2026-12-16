# MAX Bot API notification transport and linking (experimental)

API source of truth: https://dev.max.ru/docs-api/ . Requests use https://platform-api2.max.ru and the Authorization header, never a query-string access token. MAX documentation says to use its current trusted certificate chain (including the Ministry of Digital Development CA where required by the environment). TLS verification remains enabled.

Sending: POST /messages?user_id={user_id}&disable_link_preview=true with JSON {text}. Only plain text up to 4000 characters is sent. The adapter verifies HTTP 200 plus the returned message body ID and recipient dialog/user ID. It deliberately sends only password_changed, reminder and system notifications. It does not send arbitrary client-supplied content, verification/recovery secrets, attachments or bulk campaigns. MAX currently documents a limit of 2 messages per second per conversation; a future shared queue/rate limiter must enforce this across application instances. No retries on uncertain outcomes.

Linking: begin creates a random 256-bit payload and a 10-minute one-time link https://max.ru/{botName}?start={payload}. MAX delivers a bot_started update with payload and user.user_id. The webhook secret is sent in X-Max-Bot-Api-Secret and must be checked before processing. The first valid bot_started claims a user ID; the app sends a six-digit code privately through the dedicated enrollment sender. The user confirms in the original recently reauthenticated app session. This is notification enrollment, not login, MFA or account recovery. A bot_started event itself is not enough to link. Never accept user IDs or bot IDs from browser requests.

The MAX webhook uses HTTPS on port 443 with a certificate from a trusted CA; self-signed certificates and HTTP are not supported. Use one webhook endpoint per bot and do not mix webhook with long polling. Subscribe to bot_started and bot_stopped; on bot_stopped, revoke/disable the user's binding and stop future messages. MAX retries failed webhook deliveries and expects HTTP 200 within 30 seconds; acknowledge promptly and process asynchronously. Subscription secret must be 5-256 ASCII letters/digits/underscore/hyphen; this library requires at least 32 characters. The verifier compares X-Max-Bot-Api-Secret. The webhook endpoint, request-size limits, deduplication and queue worker must be implemented by the host application.

Apply migration 005 after account/profile migrations. MySQL PDO and PostgreSQL stores use DB transactions, DB clock, app/bot/account/session scoping, 10-minute expiry, five guesses, 60-second cooldown and at most five link attempts per fixed hour. User IDs are encrypted with Security Core AES-256-GCM; a separate HMAC lookup digest enforces unique ownership without storing plaintext. Re-link requires explicit unlink. Keys are per application/bot and must remain outside source control. Persistent stores are not HTTP endpoints. Check account active status, consent, user notification preference and binding immediately before each send. A stopped bot must be disabled/revoked; the MAX webhook event handler must call unlink or equivalent revocation.

MAX bot creation is currently available only to verified Russian legal entities, individual entrepreneurs and self-employed residents of Russia; bot creation is followed by moderation and token issuance. This is an external onboarding requirement, not something the code can bypass. No real bot, token or messages are included in this repository. No production migration or live sends were performed.

References:
- https://dev.max.ru/docs-api/methods/POST/messages/
- https://dev.max.ru/docs-api/methods/POST/subscriptions/
- https://dev.max.ru/docs-api/objects/Update/
- https://dev.max.ru/docs-api/methods/GET/me/
