# Coding receipt preview Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to execute task by task; TDD for all features.

**Goal:** A real, explicitly authorized fixture write emits independently checkable prior approval, execution and observer evidence.

**Architecture:** `packages/core/src/coding-profile.mjs` defines strict signed data and verification. `packages/integrations/coding/src/files.mjs` offers guarded fixed-name IO; `workflow.mjs` handles operator initialization, pre/post observation, approval and the one-use writer. A dedicated stdio action server is separate from the existing read-only verifier.

**Tech Stack:** Node 20+, built-in fs/crypto, existing core JCS/Ed25519, official MCP SDK, Zod.

**Spec:** docs/superpowers/specs/2026-12-28-coding-receipt-preview.md

## Global Constraints
Fixed synthetic README bytes only, operator-controlled root, no arbitrary path/text/command/tool, no network/production claims. Independent observer process and role keys; local same-user limitation. All new code local commit only. Existing booking scope unaffected; separate signed profile.

## Review Focus
Wrong signer aliases with same key; record/document substitution across runs; atomic approval reservation concurrent and restarted; symlink/hardlink or replaced root; crash consumed state and missing output; privacy boundary.

### Task 1: profile and verification
Files: packages/core/src/coding-profile.mjs, tests/coding-profile.test.mjs, schemas/v0.1/coding-evidence-package.schema.json.
Interfaces: CODING_PROFILE, CODING_VERSION, ROLES, BEFORE, AFTER, makeAction(runId,approvalId), makePayload(kind,action,fields), makePackage(action,approval,records), verifyCodingPackage(pkg,{trustedKeys}).
- [x] Write red strict profile tests: valid, missing execution/post, wrong signature/role/key, substituted action/run, expired timestamp, wrong observed output.
- [x] Verify red (missing profile module), implement strict canonical profile, rerun tests green.

### Task 2: local workflow
Files: packages/integrations/coding/src/{files,workflow}.mjs, tests/coding-workflow.test.mjs.
Interfaces: initializeRun(root), observeBefore(root), approveRun(root,approvalId), createCodingWriter(root) -> {applyApprovedChange(approvalId)}, observeAfter(root). Root must be newly created by init; fixed files only. All signed outputs use Task 1.
- [x] Write and run red tests for lifecycle, denied action/no changes, concurrent/restarted marker, mismatched state, missing observer, link/root checks.
- [x] Implement bounded fixed-path file IO, signed pre/approval/execution/post, exclusive consumed marker, rerun tests.

### Task 3: actual SDK integration
Files: packages/integrations/coding/src/stdio-writer.mjs, cli/coding-preview.mjs, existing local-verifier/stdio-verifier, tests/coding-stdio.test.mjs.
- [x] Red tests launch actual SDK client/writer, wrong parameter rejection, verify intermediate and final receipt with separate client, invalid startup.
- [x] Implement strict CLI and dedicated MCP server, profile dispatch and minimized verifier output. Rerun tests.
- [x] Add setup docs with real Codex instructions and limitations, update README/scripts. Run full suite, lint, typecheck, build, audit, independent package and demo. Commit, archive; independent review and Windows test handoff.

## Ledger
Baseline c6e85f9; independent existing clone, feature/local-verifier-plugin. No modifications on main. Shared interfaces 1→2→3 use fixed role IDs and action object; preflight review found no planned conflict.


## Verified Linux completion
- Task 1: profile module was absent (red); 8 coding profile tests green, including null-placeholder regression red→green. Local commit 04c77d1.
- Task 2: workflow module was absent (red); 13 actual filesystem tests green (including signed expired approval, missing observer signer, symlink/hardlink, concurrent/restart, interrupted one-use marker).
- Task 3: CLI/server absent (red); two real stdio client tests green against worker and verifier child processes and explicit operator CLI subprocesses. Competing writer processes permit exactly one fixture write; fresh process replay rejected; independent post-observation changes INDETERMINATE to VERIFIED; tampered receipt FAILED.
- Full `npm test`: 111/111 passed, no skips. Lint (34 files), typecheck, secret scan, existing web build, independent packed SDK installation/verification, original simulated MCP demo and CLI verification passed. Registry `npm audit --json`: 0 known vulnerabilities.
- No production code paths outside the owned clone were changed; no publication or permanent client configuration. No real model-host invocation or Windows Phase 2 result claimed by Linux tests. Python verifier remains booking-specific. Root handles separate review and Windows/live Codex validation.
- Ruling: preserve an incomplete receipt rather than record a failed execution if actual write/readback succeeded but post-write evidence persistence failed. This avoids claiming the effect failed when only recording failed. No automatic retry.
