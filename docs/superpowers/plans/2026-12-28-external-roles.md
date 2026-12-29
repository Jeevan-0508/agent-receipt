# External roles plan
1. RED explicit provisioning tests: public-only fresh broker and attribution, no generated PEM, existing local CLI cannot access external roles. Use distinct external metadata and public trust; reject injected local key/fallback.
2. Reuse bounded pinned TLS Transit transport with fixed role key names; contract sign only allowed text/revocation/attribution profile; locally verify every signature. Role credentials distinct and private. Strict explicit config with audit external required, no mixed private keys. Preserve service online auth and snapshot.
3. Actual OpenBao generated non-exportable five roles with sign-only tokens and exact policies, provider cross-role and export denial, actual TLS pilot complete and independent signed snapshot; outage and replay/reconcile tests. Do not claim separate OS identities when same user.
4. Full checks/documentation, source release. No push or live production service.
