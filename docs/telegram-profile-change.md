# Telegram profile contact proof

`TelegramProofIssuer::issue` and `PdoTelegramPhoneProofStore::begin/consume` accept `profile_change` in addition to registration and recovery. The purpose is included in the binding HMAC, so proofs cannot be consumed across purposes. No schema change is required.

The product must authenticate and reauthenticate the account, bind the challenge to the current session and subject, apply rate limits, and consume proof in a transaction with the contact replacement. Never use a registration or recovery proof for this operation. Existing webhook validation and expiry remain unchanged.
