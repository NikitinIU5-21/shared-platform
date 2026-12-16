# Registration policy (experimental)

Shared PHP/Node policy decides whether a registration operation may proceed. It does not create an account, validate passwords, authenticate an administrator or verify invitations.

Modes: open (self-registration), invitation (self-registration after server-verified invitation), closed (no self-registration). Administrator creation is independently configured and requires a server-authorized administrator in all modes. Unknown modes/channels or missing configuration deny by default.

Configuration is set by the application's trusted server. Request parameters must never set mode, allowAdminCreation, administratorAuthorized or invitationVerified. The caller must enforce authorization, rate limits, email/identity uniqueness, account validation, CSRF, password policy and required versioned consents. Invitation proof must be unexpired and scoped to the intended app; verify and consume it atomically with account creation, preventing replay. A route name or a boolean supplied by a browser is not proof of authorization. An intentionally unlisted link is not access control.

The policy has no database or network dependencies and identical decisions in PHP and Node. The PHP registration test is invoked by the existing PHP test entrypoint; it can also run independently. All fixtures are synthetic. Registration UI, configurable profile fields, invitations and user persistence remain outstanding. No production application changes.
