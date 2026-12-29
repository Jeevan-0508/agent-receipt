# Phase 6G plan
1. Add red recovery tests with signed historical TLS receipt, new run and independent anchor, refuse tampering/existing destinations, old action replay denial. Implement strict config validator and explicit operator recovery CLI that only archives signed redacted snapshot and provisions fresh state.
2. Dedicated runtime lock, deterministic release manifest, verifier, config and non-root unit reference, SBOM/license inventory. Red manifest tampering/unlisted/symlink tests. Build in temp; clean-room npm ci locked prod only, actual TLS+confined proof from extracted bundle.
3. Run all regressions, package/checksum and external audit handoff/docs; archive source + release bundle, no secrets. No public/push/deploy.
