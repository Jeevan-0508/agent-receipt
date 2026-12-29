# External Audit Key Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Keep the audit snapshot signer outside Agent Receipt in an optional external Ed25519 signing service.
**Architecture:** Add internal fixed-path HTTPS Transit adapter and wire into existing `createSnapshotSigner`; explicit bootstrap anchor supplied out of band. Existing snapshot envelope and independent verifier unchanged.
**Tech Stack:** Node HTTPS/crypto, OpenBao Transit, existing JCS and TLS test helpers.
**Spec:** docs/superpowers/specs/2026-12-28-external-audit-key-design.md

## Global Constraints
- Local-only Linux disposable proof, private credentials, no fallback, no real external account, no generic signing endpoint.
- Operator provisioned CA/token/anchor and exact key version. No untrusted URL or bytes from the model directly.

## Review Focus
- Real signature over exact canonical bytes; >4 KiB signed rows; wrong key/version/token/cert, private key export and cross-key denial.
- Strict config and private token file; no local PEM allowed in external mode; no redirect or provider failure bypass.

### Task 1: Provider and snapshot integration
- [x] Write `tests/external-audit-signer.test.mjs` asserting exact existing proof acceptance through TLS service, malformed/remote failure denial and strict config.
- [x] Run RED before implementation.
- [x] Implement `packages/integrations/pilot/src/transit-audit.mjs`, integrate `snapshot-key.mjs`, validate config in `config.mjs`.
- [x] Run targeted provider and snapshot tests.

### Task 2: Actual provider proof and documentation
- [x] Write and run opt-in `tests/openbao-transit.proof.mjs` against checksum-verified official OpenBao 2.7.4 after provisioning synthetic keys and scoped credential.
- [x] Verify actual snapshot with existing CLI; test key/export/version/cert/token denial and provider shutdown.
- [x] Document commands, evidence, and limits; commit local branch only.

Verified: focused signing/auth/TLS tests 21/21, official OpenBao provider plus actual Chromium dashboard verification 1/1, recovery checks 3/3 including external-mode no-partial-state regression. GPG signature of official checksums and pinned archive SHA-256 verified.
