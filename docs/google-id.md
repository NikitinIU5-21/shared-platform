# Google ID provider (experimental)

The Google adapter implements the server-side OpenID Connect authorization-code flow:
- Authorization: https://accounts.google.com/o/oauth2/v2/auth
- Token exchange: POST https://oauth2.googleapis.com/token
- OIDC discovery: https://accounts.google.com/.well-known/openid-configuration

The authorization request uses response_type=code, scope=openid email, state, nonce and PKCE S256. The token exchange sends the original code_verifier, exact configured redirect_uri, client ID and a client secret supplied at runtime by clientSecretProvider. Google requires a client secret for the web authorization-code token exchange. No refresh/offline access is requested.

## ID token verification is mandatory

The constructor requires a verifyIdToken callback. This is deliberate: the shared package does not implement JWT/JWS cryptography or fetch signing keys itself. The callback MUST use a maintained OIDC/JWT library and Google's fixed discovery document to retrieve the current JWKS URI, select a key by kid, enforce the allowed RS256 algorithm and verify the signature. It must reject none, algorithm confusion, unknown keys, invalid key use, malformed tokens and invalid signatures. Do not use Google's tokeninfo endpoint as the production verifier.

The callback receives the token and the following fixed context:
- discoveryUrl: Google's OIDC discovery URL;
- issuers: the accepted values https://accounts.google.com and the documented legacy value accounts.google.com;
- audience: this adapter's configured client ID;
- algorithms: RS256 only.

After cryptographic verification, the adapter independently checks issuer (modern or documented legacy value), audience/authorized presenter, expiry, issue time, optional not-before, nonce and stable sub. It returns only {provider: google, subject}. Email, access token, refresh token, name and other claims are discarded. The email scope is included because Google's server-flow documentation requires openid plus email or profile; email is not used as an identity key or returned by this adapter.

Use OAuthAttempts before token exchange: consume the provider-bound state and trusted browser binding exactly once, then pass the returned server-side verifier and nonce to authenticate. Never accept the verifier, nonce or client secret from browser input. The HTTP transport MUST enforce TLS certificate verification, redirect refusal, fixed destination allowlisting, bounded timeouts and secret redaction.

This adapter does not create/link accounts, issue local sessions, implement callback HTTP routes, store provider tokens, or verify a browser-supplied identity. Never auto-link by email. Production use requires a registered Google OAuth web client, exact callback URI, a real verifier callback using a maintained library, end-to-end testing and independent security review.

Official references:
- https://developers.google.com/identity/openid-connect/reference
- https://developers.google.com/identity/openid-connect/openid-connect
