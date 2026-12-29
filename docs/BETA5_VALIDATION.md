# Beta.5 validation and security boundary

**Status: local developer / pilot candidate, not independently security audited or production certified.** Verified implementation was reconstructed from a checksum-verified prior source archive after a disposable environment reset. This branch carries the exact tested code, plus public documentation, plugin packaging and CI version alignment. Historical intermediate milestones are in [host validation](HOST_VALIDATION_2026-12-28.md) and the [roadmap](ROADMAP.md).

| Check | Observed scope and result |
|---|---|
| Source regression | 240/240 Node tests, lint, typecheck, packaged SDK, build, source secret scan, npm audit 0 known findings at test time |
| Independent internal review | 21/21 targeted; exact online HTTP/session and provider readiness/orphan reproductions closed; not an external security audit |
| Linux release | Two byte-identical archive builds; 94 manifest entries; independently extracted install 96 locked production dependencies, 12/12 tests |
| WSL Windows host | 240/240 plus 3 scoped actor/TLS/recovery tests in Ubuntu 24.04 WSL2, Node 24.21; no whole Windows host confinement claim |
| Genuine Keycloak 26.8.4 | 2/2 beta.5 current release tests: OIDC S256 PKCE, exact-token two-session isolation, HTTPS-only, revocation/disabled-client and outage before write, key rotation; real stock password+TOTP LoA2, stale and lower assurance denied |
| Genuine OpenBao 2.7.4 | 2/2 beta.5 current release tests: five separately scoped non-exportable software Ed25519 keys; 20 cross-role signing denials; verified scoped TLS action and signed audit; revoked execution credential preflight denied before write |
| Offline audit | Actual Chromium authenticated signed snapshot against separate public anchor; dashboard reports historical claims, not current ledger truth. Browser proof was earlier scoped preview |
| Native model | Actual Codex, Qwen and Llama fixed synthetic workflow proofs, differing adapters and versions documented historically; no claim of general reliability or actual native Claude invocation |
| Native Windows Codex→WSL | Actual model propose returned AWAITING_HUMAN_REVIEW. Read-only host correctly denied apply, no execution evidence or target change. Fresh distinct synthetic proposal via genuine agent-only client, separate exact review/signed approval; actual native Codex approved tool apply returned INDETERMINATE; independent actual-byte observer and signed audit VERIFIED; control replay HTTP409. Linux agent UID separated from service UID; Windows/WSL administrator remains trusted. Both isolated services stopped and credentials removed |
| Codex marketplace package | Actual local marketplace add/install/list on isolated Codex HOME; both default MCP declarations empty. Configured verifier installed from separate copy, installed manifest actual SDK stdio 4/4: valid VERIFIED, tampered FAILED, traversal and missing NOT_CHECKED. Optional WSL action package installed inert in Linux; Windows marketplace integration itself untested. No public marketplace listing |

## Reproduction

Use [quickstart](BETA5_QUICKSTART.md), [local pilot service](LOCAL_PILOT_SERVICE.md), [Keycloak integration](KEYCLOAK_INTEGRATION_PROOF.md), [live introspection](KEYCLOAK_LIVE_INTROSPECTION.md) and [OpenBao proof](EXTERNAL_AUDIT_SIGNING.md); opt-in provider tests require independently retrieved checksum-verified binaries, loopback only, ephemeral synthetic roles. Exact final release ZIP SHA256 `321ef98f5947a08f5f8dd0bbcb32e126867b3cea53d12977056bf27aeb83c8a4`. Genuine provider rerun on unchanged release passed 4/4; all 95 archive file entries matched extracted files. No raw bearer, keys, private logs, real accounts, customer data or generated state committed.

## Explicit nonclaims

No universal action interception, automatic approval, causal truth guarantee, production identity service, hardware-backed HSM, independent organizational security domains, whole-host isolation, external security certification, customer consent/acceptance, storage rollback guarantees, regulatory compliance guarantee or public production deploy. Real enterprise acceptance needs qualified deployment, independent security review, production key and identity lifecycle, retention/privacy, incident/rollback operational controls and consenting pilot. See [release gates](RELEASE_CANDIDATE_CHECKLIST.md) and [external pilot handoff](EXTERNAL_PILOT_HANDOFF.md).
