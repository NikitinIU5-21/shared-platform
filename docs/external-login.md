# External login orchestration

ExternalLoginService composes OAuthAttempts, the four provider adapters, ExternalIdentityService and SessionService into one server-side login flow. It is application-local library code, not a central identity server.

1. The application creates a high-entropy browser binding and stores it in a Secure, HttpOnly, SameSite=Lax cookie. Never expose the binding, verifier or nonce in page JavaScript or JSON.
2. Call begin(provider, browserBinding). It stores a one-use, provider-bound OAuth attempt and returns only the provider authorization URL, state and expiry. Redirect the browser to that URL.
3. The provider returns to the application's registered callback. Pass the callback fields and the browser-binding cookie to complete(provider, response, browserBinding). The service consumes state and binding before exchanging the code.
4. The provider adapter verifies the provider token and returns only provider + stable subject. The service resolves the explicit local account mapping; it never creates an account or auto-links by email.
5. Session creation is committed only if the local account is still active and the same provider mapping still exists. The MySQL/PDO and PostgreSQL session stores lock the account first, then the provider mapping, in one transaction. This closes the race where an account is disabled or a provider is unlinked between identity resolution and session creation.
6. The result contains an opaque local session token for the calling server. The HTTP handler must set it in a Secure, HttpOnly, SameSite cookie and must not return it in JSON, place it in a URL or log it.

Provider callback fields:
- Yandex: code + state; the server-side attempt supplies the PKCE verifier.
- VK ID: code + state + device_id; the server-side attempt supplies the PKCE verifier.
- Google: code + state; the server-side attempt supplies the PKCE verifier and nonce.
- Apple: form_post callback with code + state; the server-side attempt supplies the nonce. The browser-delivered ID token is not trusted by the adapter; it verifies the ID token from the server-side token exchange.

Unlinked identities return identity_not_linked. Account creation and authenticated provider linking are separate explicit flows and are not performed by this login service. A callback with invalid state/browser binding is rejected and cannot be replayed. Authorization URLs are restricted to each provider's fixed HTTPS host.

Before production use, the consuming application still needs its own callback routes, cookie policy, Origin/CSRF checks, request rate limits, secure client-secret providers, real JWT signature verifiers, and end-to-end testing.
