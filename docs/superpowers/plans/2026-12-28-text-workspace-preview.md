# Project-scoped text workspace Implementation Plan

> For agentic workers: superpowers:executing-plans, TDD for each task. Local isolated feature/local-verifier-plugin, base 6274bfb, no push.

**Goal:** A reusable, fresh-human-approved documentation change with independently observed signed receipt.

**Architecture:** New strict text profile, guarded local workflow, separate operator CLI and MCP proposal/apply server, existing read-only verifier profile dispatch.

**Tech stack:** Node 20+, built-in fs/crypto, existing JCS and official MCP SDK; no dependencies.

**Spec:** docs/superpowers/specs/2026-12-28-text-workspace-preview.md

## Constraints
Operator-initialized absent disposable root; up to 16 allowlisted .md/.txt targets/32 proposals; 16,384 bytes, UTF-8 controls rejected, create/replace only; no private data/global hooks/commands/network/user repo. Fresh signed approval via exact review digest for every proposal; one-use reservation and serialized modification; independent observation separate from writer; receipt excludes filename/text.

## Review focus
Approval/decision race, stale existing content, create collision, same-target competing proposals, replaced directories/links, malformed/null record, role collision and privacy, interruption/fresh approval behavior.

### Task 1: profile
Files: packages/core/src/text-profile.mjs, tests/text-profile.test.mjs, schema. Interfaces: TEXT_PROFILE, TEXT_VERSION, TEXT_ROLES, makeTextAction(runId,approvalId,operation,targetHash,beforeHash,afterHash), makeTextPayload/makeTextPackage, verifyTextPackage. Signed pre and approval reviewDigest match; verify null missing state for create.
- [x] Red tests for create/replace, wrong review signature/digest, missing/conflicting outcome, changed target, no-op/invalid scope. Implement profile, run green.

### Task 2: workflow
Files: packages/integrations/text/src/workflow.mjs, existing guarded file helper additive capability, tests/text-workspace.test.mjs.
Interfaces initializeTextWorkspace(root,targets), createTextWriter(root) {proposeTextChange(filename,operation,text),applyApprovedTextChange(id)}, reviewTextProposal(root,id), approveTextProposal(root,id,digest), rejectTextProposal(root,id), observeTextAfter(root,id).
- [x] Red real-filesystem tests create vs replace twice, no write before review/approval, rejected/wrong digest, stale/mismatch, replay, competing proposals; invalid names and bounded content, link/root, missing observer. Implement guarded workflow; run green.

### Task 3: protocol and documentation
Files: CLI text-preview.mjs, stdio-text-writer.mjs, local verifier dispatch, tests/text-stdio.test.mjs, guide and readme.
- [x] Red actual SDK server tests with separate operator subprocesses and read-only verifier; implement CLI + MCP handlers, strict typed arguments, minimize output and explicit fresh proposal instructions.
- [x] Run new tests and full regressions, lint/typecheck/build/secret scan/audit, independent pack+demo, document exact commands/limitations and schema; commit local and archive tracked source only.

## Ledger
Baseline 6274bfb. Existing Phase 1 and 2 semantics stay separate. Task 1 produces strict profile; task 2 uses exact proposal/action/digest interfaces; task 3 uses task 2 and profile-dispatch.


## Verified Linux completion, 2026-12-28
- Base: Phase2A commit 6274bfb. Task 1 tests failed before module existed, then 5/5 profile tests passed. Scope: strict version, signature/role, create vs replace, null absence, review binding, tampered target, no-op denial.
- Task 2 tests failed before workflow module existed, then 12/12 real filesystem tests passed. Scope: two distinct operations, exact local review/approval digest, rejected/changed proposals, stale content, concurrent and restarted use, signed expired approval, missing observer, unchanged outside sentinel, path restrictions, hardlink/symlink, replaced workspace. Explicit stale-approval revival regression failed before reservation order was tightened, then green.
- Task 3 actual SDK end-to-end failed before CLI and two-tool server existed, then 1/1 passed. Separate operator CLI subprocesses and read-only verifier, two distinct create/replace actions, wrong digest and substitution rejected, intermediate INDETERMINATE and final VERIFIED, each replay rejected.
- Final `npm test`: 129 pass, 0 fail, 0 skips (111 prior + 18 new). Syntax lint 41 JavaScript files, consumer typecheck, secret scan, existing web build, independently installed core/SDK package verification, original MCP demo and CLI verification passed. Registry `npm audit --json`: 0 known findings at check time. `git diff --check` passed. No dependency upgrade.
- Root's independently exercised Phase 1/2A actual Windows and live Codex evidence included at docs/HOST_VALIDATION_2026-12-28.md. This Linux run does not claim updated live host or Windows proof for Phase3A, production readiness, external security audit, or Claude Code model invocation.
- Ruling: reserve valid signed approval before current-time, lock and live pre-state checks, so even busy/stale/expired attempts require fresh explicit approval. A global workspace mutation lock is simpler and stronger than per-target locking at this stage; serializes even independent targets. Crash/uncertain failed mutation leaves lock fail-closed. No restoration of old bytes revives consumed approval.
- Ruling: use additive scoped guard methods with explicit filename predicates only in new text workflow; original fixed fixture methods delegate to identical original constraints and booking verifier retains prior scope. No global interception.


## Subsequent isolated Windows and live Codex verification
The root's actual Windows test of bb4c6f1: clean `npm ci --ignore-scripts`, online npm audit 0 findings; 129 tests = 126 passed, 0 failed, 3 OS symlink skips; lint (41 files), typecheck pass. Two model MCP proposals (REPLACE README.md and CREATE notes.txt) returned AWAITING_HUMAN_REVIEW without changing pre-state; operator reviewed exact text and signed separate fresh approvals. Live apply+verification initially INDETERMINATE, separate observer CLI VERIFIED, actual approved bytes matched, final read-only live verifier returned all six statuses VERIFIED for both. Automated replay tests passed; no actual live replay attempted. Exact synthetic contents, host version and boundaries in [host validation](../../HOST_VALIDATION_2026-12-28.md). No actual Claude model invocation, CLI absent on tested PATH.
