# CRM v0.1 release scope

Freeze feature expansion. First platform consumer: MyVocalDiary. Finish existing CRM changes, review CI and documentation, and resolve release-blocking defects only.

Confirmed workflow success: 51330941890, 51331881613, 51332137098, 51332341212 (head 350eb76a0ab519672aef1c0b6fbb5033b4267520).

Deferred until actual consumer requirements: full distributed maintenance parity across PHP and every product writer, production migration orchestration, real infrastructure deployment. Existing optional adapters are not a production-wide fence. Legacy plaintext entry points must not be used for real personal data. Do not enable migration or restore against real data until exclusive transaction integration and all writers are verified.

Release candidate acceptance: review actual changed files and CI jobs, document supported APIs and limitations, fix regressions, review PR before merge. No Dell, REG.RU or production changes. Synthetic data only. No readiness percentage substitutes for acceptance evidence.

## Platform release boundary
CRM feature freeze remains in effect. Shared Platform v0.1 additionally requires the previously agreed independent Calendar Core and Billing Core baseline modules. Complete these before the official platform release; avoid unrelated expansion and defer consumer-specific features until MyVocalDiary integration.
