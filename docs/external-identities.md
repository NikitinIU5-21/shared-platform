# External identity linking (experimental)

The service resolves and explicitly links provider subjects to local account IDs. Experimental provider adapters are available for Yandex ID, VK ID, Google ID and Apple ID; the ExternalLoginService composes them with one-use OAuth attempts, explicit local identity resolution and atomic local-session issuance. See the provider-specific guides for protocol and verification requirements. It never uses email, login, name or other profile attributes to auto-link. The only identity key is (application_id, provider, provider_subject). Provider is an application-configured allowlist.

Link and unlink operations require trusted server-side context: authenticated local subject from a verified session, recent reauthentication, and explicit confirmation. Never construct these flags from request body/query parameters. The HTTP layer must verify CSRF, enforce rate limits and ask for fresh proof of control of the external provider before linking. The provider subject must come directly from the validated provider adapter, never from browser input.

The store must atomically enforce:
- unique (application_id, provider, provider_subject): one external identity can belong to only one local account;
- unique (application_id, subject_id, provider): one account may link at most one identity for each provider;
- active local account required for link and resolve;
- unlink only the specified account's mapping and only when a password credential or another active provider identity remains.
- foreign keys and transactions prevent account deletion/disable races.

Unmapped external identity does not silently log in or attach to an account. The application must apply registration policy and a separate account creation/activation flow. Existing accounts must be linked only from an authenticated account settings flow. Provider email equality is never sufficient.

Node and PHP implementations are policy/orchestration layers. The store interface is intentionally abstract; production MySQL/PostgreSQL adapters and transaction-level concurrency tests are still required. Tests use synthetic in-memory fixtures. No production application changes. Not production-ready.
