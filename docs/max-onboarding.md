# MAX bot onboarding checklist

MAX bot creation is currently restricted to verified Russian legal entities, individual entrepreneurs and self-employed residents of Russia. Complete profile verification, create the bot and wait for moderation before expecting a production token. Do not put access tokens or webhook secrets in GitHub, frontend code, issue descriptions or logs.

1. Complete partner/business profile verification in MAX for Business.
2. Create the bot, complete moderation and securely store its access token in the hosting secret store.
3. Confirm the bot identity with GET /me and compare returned bot user_id/username to the configured bot.
4. Configure one public HTTPS webhook on port 443 with a trusted certificate. Install any required trusted CA certificate in the server trust store; do not disable TLS verification.
5. Subscribe to bot_started and bot_stopped using POST /subscriptions and a random 32+ character secret. Save the secret separately and validate X-Max-Bot-Api-Secret with constant-time comparison.
6. Ensure webhook processing is idempotent and acknowledges HTTP 200 within 30 seconds; enqueue work before returning. Do not mix webhook and long polling.
7. Test a user opening the bot's deep link, receiving the code, confirming in the original app session, receiving a notification and unlinking.
8. On bot_stopped, revoke the binding and stop future messages. Check user notification consent/preferences and account status before every send.
9. Monitor 429 responses and enforce MAX's current documented per-dialog limit (2 messages/second) with a shared queue/rate limiter.

The library currently provides the transport, link orchestration, storage and test fixtures. It does not create the bot, provision secrets, deploy webhook endpoints or send live messages.
