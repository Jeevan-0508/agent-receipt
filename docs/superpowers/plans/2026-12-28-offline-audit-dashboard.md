# Offline audit dashboard Implementation Plan

> Use superpowers:executing-plans and TDD. Isolated feature/local-verifier-plugin, base e62998f; no push.

**Goal:** A useful operator read-only dashboard of independently produced redacted evidence-check summaries, never claiming browser verification.

**Architecture:** Add audit metadata to existing bounded Node verification path (not MCP output), local explicit CLI report, shared strict pure report validator/aggregation for browser, redacted sample generation, standalone offline bundled React/CSS entry, actual browser QA.
**Tech stack:** Existing Node/W3C JCS/Ed25519, React/Vite/Playwright; no dependencies.
**Spec:** docs/superpowers/specs/2026-12-28-offline-audit-dashboard.md.

## Constraints
Evidence directory explicit, trust outside root, 100 files, max 1 MB receipt/report, no raw content in summary/browser, no key hints, no remote server, no approval/signing/mutation. Ledger NOT_CHECKED and unsigned reports labelled reported only. Preserve original demo; local file offline.

## Review focus
Tampered signed evidence, attacker key hint/unknown trust, inconsistent status/duplicate, raw field injection/oversize, conflict variant visibility, no network/retention, responsive/keyboard.

### Task 1: summary CLI and schema
Files: packages/integrations/mcp/src/local-verifier.mjs, packages/integrations/audit/src/{report,report-schema}.mjs, cli/audit-summary.mjs, tests/audit-report.test.mjs. Interfaces createAuditReport({evidenceDir,trustedKeysPath,filenames,mode}), parseAuditReport(input), groupAuditRows(report), filterAuditRows.
- [x] Red tests valid/failed/incomplete/unknown trust/unsupported/bad/missing/oversize, duplicate variants and strict report schema; implement audit path and CLI, green.
### Task 2: dashboard
Files: apps/web/audit.html, src/audit.jsx, src/audit.css, sample JSON, separate Vite audit config and build script.
- [x] Red browser test for offline file UI, synthetic sample, status filters/search, details, invalid import, duplicate grouping, export, clear, mobile, no HTTP/network/storage. Implement design with strict parser and actual sample generator; green.
- [x] Document guide/roadmap, Phase4B Windows independent result, Phase4C gates, exact checks/screenshots. Full tests and existing demo browser regression; local commit/source + offline artifact.


## Verified Linux completion, 2026-12-28
- Base e62998f; red missing audit report modules followed by five deterministic tests passing: genuine/altered/incomplete/unsupported/invalid/missing/oversized receipts, independent external trust (including bad trust/key hints), exact dedup/conflicting variants, strict report import and inconsistent fake verified claims, actual CLI stdout/redacted error behavior.
- Synthetic sample generated with real signed booking, coding and text fixtures via existing deterministic verifier; 8 inputs, 7 distinct rows, one collapsed duplicate, 3 VERIFIED/1 FAILED/2 INDETERMINATE/1 NOT_CHECKED. Actual signed data and key material were temporary only; bundled sample is redacted summary.
- Browser QA red original system Chromium executable missing and Playwright CDN 403. Temporary npm-packaged Chromium headless 158.0.1 installed under /tmp only; no product dependency. Actual Playwright file:// standalone HTML: rendered sample and 7 rows, conflict and disposition/profile filters, pseudonymous search, keyboard control focus, details, invalid/raw-field report rejection retaining existing data, valid imported summary plus fabricated schema-consistent claim clearly labeled not independently authenticated, redacted download with all 8 inputs, clear/sample reload, responsive no document overflow at 390px, mobile detail focus, no HTTP requests or local/session storage. Actual desktop and mobile screenshots reviewed.
- Original workbench Playwright E2E initially failed only an existing Google Fonts ERR_EMPTY_RESPONSE; independently identified exact request; vendored original Manrope and DM Mono Latin WOFF2 Fontsource 6.0.0 with SIL OFL licences, preserving typography while eliminating network request. Original 7 scenarios, findings, provenance, responsive, console/page errors all passed. New offline audit uses system fonts.
- Final npm test 148 pass / 0 fail / 0 skip (143 base + 5 new). Lint 60 JS files, typecheck, secret scan, existing workbench + offline audit build, independent packed SDK verification, original MCP demo and CLI, npm audit 0 findings, original and audit browser E2E, git diff --check all passed.
- Root's supplied Phase4B independent 7 Linux tests and Windows 143 total = 130 pass / 13 explicit platform skips / 0 fail; lint 53/typecheck/audit zero included in docs/HOST_VALIDATION_2026-12-28.md. Prior Qwen and Codex model evidence preserved. No new native-host/enterprise or Windows dashboard proof claimed.
- Ruling: CLI reuses bounded local Node signature/profile verification rather than browser duplicating crypto; unsigned summary cannot authenticate provenance. Even schema-consistent fabricated claims are marked reported/unverified by browser; ledger NOT_CHECKED. Authoritative evidence remains original receipts and independently established trust. Offline single HTML avoids needing any local or remote server.
- Ruling: exact duplicate values are collapsed only within one trust-scoped report; differing canonical evidence with same claimed ref remains visible with conflict label. Export preserves every input and report context, not only filtered rows.
