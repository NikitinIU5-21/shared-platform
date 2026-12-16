# Yandex ID provider (experimental)

Implementation follows the official Yandex OAuth 2.0 authorization-code flow:
- Authorization: https://oauth.yandex.ru/authorize
- Token exchange: POST https://oauth.yandex.ru/token (form encoded, grant_type=authorization_code, client_id, code, code_verifier)
- Profile: GET https://login.yandex.ru/info?format=json with Authorization: OAuth <access_token>

PKCE S256 is used; Yandex documentation states client_secret is not required when code_verifier is supplied. The callback URI must exactly match a URI registered in Yandex OAuth. Use HTTPS in production; HTTP is allowed only for localhost development. The client secret is deliberately not used or stored by this adapter.

Only the minimal login:info scope is requested. The profile response client_id must exactly match the configured client ID. The Yandex `psuid` pseudonymous user identifier (scoped by Yandex to the OAuth client) is used as the provider subject, rather than the cross-service account `id`. The Yandex login is also discarded. Email, phone, name, birthday, avatar, access token and refresh token are discarded. The local app should store only `(application_id, provider, psuid)` for identity mapping. Never link an existing account solely by matching a username or email. The application's account-linking workflow must require a currently authenticated account or explicit secure linking approval and persist (application_id, provider, provider_subject) with uniqueness.

Call OAuthAttempts.consume('yandex', state, trusted browser binding) before exchanging the authorization code; reject missing/invalid state, provider errors, browser mismatch and replay. The returned verifier is server-side only. Build the authorize URL from the verified attempt. Do not accept client-supplied redirect URIs, client IDs, scopes, state or verifier. Do not expose tokens in logs or URLs. The Node implementation disables redirects and uses a bounded timeout; PHP transport is injected and MUST enforce TLS certificate verification, fixed destination allowlisting, redirects disabled, bounded timeouts and no request/response secret logging.

This provider adapter returns only normalized identity. It does not create/link accounts, issue local sessions, implement callback HTTP routes, or persist provider credentials. Tests use synthetic responses and do not call Yandex. Production enablement requires real Yandex app registration, exact callback configuration, consent review, persistent OAuth attempt/account stores, end-to-end testing and independent security review.

Official docs:
- Authorization code and PKCE: https://yandex.ru/dev/id/doc/ru/codes/screen-code
- User profile API: https://yandex.ru/dev/id/doc/ru/user-information
- OAuth overview: https://yandex.ru/dev/id/doc/ru/concepts/ya-oauth-intro
