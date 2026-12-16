# Apple ID provider (experimental)

The Apple adapter implements the Sign in with Apple web authorization-code flow:
- Authorization: https://appleid.apple.com/auth/authorize
- Token exchange: POST https://appleid.apple.com/auth/token
- Public signing keys: https://appleid.apple.com/auth/keys

The authorization request uses response_type=code id_token, response_mode=form_post, state and nonce. The callback also receives an ID token; the adapter ignores that browser-delivered token and verifies the ID token returned by the server-side token exchange. Apple sends the callback as an HTTP POST with form-encoded fields; the application callback must accept POST and validate/consume the original OAuth state and trusted browser binding before exchanging the code. The adapter intentionally does not send PKCE parameters because Apple's documented web authorization request does not specify them. Do not assume a provider supports PKCE unless its current protocol documentation confirms it.

The token exchange requires a client_secret JWT. Supply it through clientSecretProvider; do not store the Apple private key or generated secret in this repository. Generate the JWT in the consuming application's protected runtime using Apple's Sign in with Apple private key and a maintained JOSE library. Sign the client-secret JWT with ES256 and the P-256 curve. Its claims must use the developer Team ID as iss, the configured App ID/Services ID as sub, https://appleid.apple.com as aud, and bounded iat/exp; Apple's maximum accepted lifetime is six months. Prefer short-lived credentials and a secret manager.

## ID token verification is mandatory

The constructor requires a verifyIdToken callback. The shared package does not implement JWT/JWS cryptography or fetch signing keys itself. The callback MUST use a maintained JWT library, retrieve Apple's current JWK set from the fixed https://appleid.apple.com/auth/keys endpoint, select the key by kid, enforce RS256, and verify the signature. Apple may publish multiple keys and rotate them; do not pin a single key. Reject none, algorithm confusion, unknown keys, malformed tokens and invalid signatures.

The callback receives the token and the following fixed context:
- jwksUri: Apple's fixed public key endpoint;
- issuer: https://appleid.apple.com;
- audience: this adapter's configured client ID;
- algorithms: RS256 only.

After cryptographic verification, the adapter independently checks issuer, audience/authorized presenter, expiry, issue time, optional not-before, nonce and stable sub. It returns only {provider: apple, subject}. Access token, refresh token, email relay address, name and other claims are discarded.

Apple's authorization code is single-use and valid for five minutes. The redirect_uri must be a registered public HTTPS URI; local HTTP callbacks and IP-address redirects are rejected. Never accept client ID, redirect URI, nonce, state or client secret from browser input. The HTTP transport MUST enforce TLS certificate verification, redirect refusal, fixed destination allowlisting, bounded timeouts and secret redaction.

This adapter does not create/link accounts, issue local sessions, implement callback HTTP routes, persist Apple tokens or perform account deletion/revocation. Never auto-link by email. Production use requires a registered Apple Services ID/App ID and private key, a real verifier callback using a maintained library, end-to-end testing and independent security review.

Official references:
- https://developer.apple.com/documentation/signinwithapplerestapi/request-an-authorization-to-the-sign-in-with-apple-server.
- https://developer.apple.com/documentation/SigninwithAppleRESTAPI/Generate-and-validate-tokens
- https://developer.apple.com/documentation/signinwithapple/verifying-a-user
- https://developer.apple.com/documentation/signinwithapplerestapi/fetch-apple%27s-public-key-for-verifying-token-signature
- https://developer.apple.com/documentation/accountorganizationaldatasharing/creating-a-client-secret
