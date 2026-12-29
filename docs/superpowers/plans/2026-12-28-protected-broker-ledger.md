# Protected broker ledger Implementation Plan

> Use superpowers:executing-plans and TDD. Local feature branch, baseline 8c1923a, no push.

**Goal:** Protect one-use ledger, agent key and actual target from the confined actor, while preserving precise fresh-human approval and independent verification.

**Architecture:** Add broker-ledger workspace mode and file+directory fsync exclusive protected reservation, guard durable lock; trusted stdio broker only serves scoped MCP operations with anchored trust. Rootless fixed actor launch without run mount. Existing operator workflow remains.

**Tech:** Node 20+, Linux rootless bwrap/unshare, official MCP SDK; no new dependencies.
**Spec:** docs/superpowers/specs/2026-12-28-protected-broker-ledger.md

## Constraints
Operator-owned new disposable root, no public service, no arbitrary exec/sign, exact approval per action, no host settings/accounts or production data. Linux-specific guard and no unconfined fallback. Actor only crossed stdio, read-only source, no run/vault mount. Scope limited to existing text proposals.

## Review focus
Reservation durability/ordering, immutable binding, restored pre-state replay, interruption and held lock, trust substitution, direct wrapper bypass, bounded frames, hostile requester direct file access, blocked actual host claim.

### Task 1: broker ledger mode
Files: packages/integrations/coding/src/files.mjs (durable directory sync additive), packages/integrations/text/src/{workflow,broker-ledger}.mjs, cli/text-preview.mjs, tests/broker-ledger.test.mjs, tests/helpers/interrupted-reservation.mjs. Interfaces initializeBrokerWorkspace(root,targets,vault), createBrokerWriter(root,authoritativeTrustPath), reserveBrokerApproval(ledger,action,approval).
- [x] Red tests: broker mode restricts direct writer, durable marker contains exact binding, unauthorized/expired, concurrent/restart/restored target, interrupted reservation/lock. Implement guarded durable ledger and separate mode; verify.
### Task 2: fixed broker and confined SDK actor
Files: packages/integrations/text/src/stdio-broker.mjs, protected-launch.mjs (actor-no-run launcher), tests/helpers/broker-actor.mjs, tests/broker-isolation.test.mjs.
- [x] Red actual crossed stdio proof tests, wrong anchor/direct mount, hostile actor direct read/write/unlink/proc attempts, two concurrent/replay and separate operator post-observation, bounded frame. Implement fixed broker and actor sandbox, no arbitrary RPC. Green.
- [x] Document exact broker setup/proof/limitations, Phase4A Windows evidence, roadmap, all checks and local archive.


## Verified Linux completion, 2026-12-28
- Base 8c1923a Phase4A. Task 1 red on absent broker workspace/ledger then five real protected ledger tests passed: direct writer/Phase4A mount refusal, unauthorized no target write, exact approval/review/action/proposal/run binding, concurrent one application and process restart after trusted harness restored pre-state, valid expired signed grant consumes marker without write, separate interrupted reservation/held-lock process denial. Separate red→green missing reservation check blocks both operator observer and broker verification.
- Task 2 red on absent broker and actor entrypoints, then actual SDK crossed-stdio broker isolation and oversized frame tests passed. Confined SDK actor mounts no run, target, key, vault, ledger or trust directory; direct read/write/unlink outside, approval state and /proc alias access denied; source RO, no host env, zero caps, only lo network, nested userns denied. Exact operator review/approval outside; concurrent actual MCP apply exactly one, partial INDETERMINATE, replay denied; external observer completes VERIFIED; new broker verifies receipt+ledger; after prior independent observation trusted harness restores prestate, new broker denies old approval. An oversized input frame cannot progress to subsequent initialization; no target or ledger change. No private listener/network service.
- Final npm test 143 pass/0 fail/0 skips (136 prior + 7 new). Lint 53 JS files, typecheck, secret scan, existing web build, independently packed SDK, original MCP demo and CLI verification passed. Registry npm audit --json: zero findings. git diff --check passed after removing documentation whitespace. No new dependencies.
- Previous root Phase4A independent Linux 7/7 custody isolation rerun, Windows 130 pass 0 fail 6 explicit skips, audit zero, lint 47 files and typecheck pass documented in docs/HOST_VALIDATION_2026-12-28.md. Independent local Qwen/Ollama exact model tool results also documented there; no different Qwen foundation family claim, no full end-to-end Qwen workflow claim, no protected broker model-host claim.
- Ruling: use protected exclusive marker file and sync containing directory rather than adding a database or native dependency. Trusted broker protocol prevents reuse; actor cannot access state. Hardware failure/distributed durability, external admin, protected real model-host identity and separate revocation are not solved.
- Ruling: verify_text_receipt checks known ID against exact reservation before returning verified scoped summary; preserve existing standalone text profile semantics. No raw fields or arbitrary filenames are returned. No unconfined fallback. No push/merge/public service.
