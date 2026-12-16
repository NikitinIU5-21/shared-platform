# VK ID provider (experimental)

Implementation follows VKCOM's current official VK ID Web SDK (OAuth 2.1, PKCE):
- Authorization: https://id.vk.ru/authorize
- Authorization-code exchange: POST https://id.vk.ru/oauth2/auth
- PKCE method is the lowercase string `s256`.
- The callback supplies `code`, `state`, and `device_id` (SDK callback type is `code_v2`).
- The token exchange sends `grant_type=authorization_code`, `redirect_uri`, `client_id`, `code_verifier`, `state`, and `device_id` in the query, with `code` in the form body.
- The response state must match the original state; the official SDK performs this check.

No client secret is used. Do not send legacy VK OAuth credentials or endpoints. Use exact registered redirect URI; HTTPS in production, localhost HTTP only in development. The browser callback must be bound to the server-created OAuth attempt and trusted browser binding before exchange. The device_id is required and must be passed unchanged after strict length/character validation.

Only the provider's numeric user_id from the token endpoint is used as the provider subject. Access, refresh and ID tokens are discarded by this adapter and must never be logged or sent to the browser. No email, phone, avatar or name scopes are requested. The application stores only (application_id, provider, provider_subject). Never link by matching email or username. Account linking requires a currently authenticated local account and explicit approval.

Node fetch disables redirects and uses a bounded timeout. PHP transport is injected and MUST enforce TLS certificate verification, redirect refusal, fixed destination allowlisting, bounded timeouts and no request/response secret logging. Because VK's SDK places code_verifier in the token endpoint query string, reverse proxies and HTTP clients must redact query strings in logs. Tests use synthetic responses and do not call VK.

This adapter does not implement callback routes, OneTap UI, persistent OAuth attempt storage, account linking or local session issuance. OneTap is a presentation SDK feature and can be added in an application-specific frontend; the backend adapter is reusable. Production use requires app registration, exact callback configuration, real end-to-end testing and independent security review.

Official implementation reference: https://github.com/VKCOM/vkid-web-sdk
