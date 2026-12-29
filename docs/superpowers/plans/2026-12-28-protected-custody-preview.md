# Protected custody preview Implementation Plan

> For agentic workers: superpowers:executing-plans, TDD. Isolated branch feature/local-verifier-plugin, base 91f098c. No push/merge.

**Goal:** Keep operator approval and observer keys outside a confined agent process while preserving scoped text receipt workflow.

**Architecture:** role-aware signer-provider contract; optional separate operator vault for new protected runs and operator CLI; existing text writer retains agent-only key provider. Rootless Linux fixed launcher and real SDK adversarial isolation proof.

**Tech stack:** Node 20+, built-in fs/crypto, existing SDK, Linux unprivileged unshare and bubblewrap. No dependencies or OS privilege modifications.

**Spec:** docs/superpowers/specs/2026-12-28-protected-custody-preview.md

## Constraints
Generated keys only, new disposable root+vault, actual rootless local confinement proof not claim for unconfined host. No private key exposure, unrestricted signing endpoint, Windows setting, production side effects or public network. Fresh human exact approval each action. Legacy Phase3A semantics remain.

## Review focus
Vault accidentally mounted/bound or alias path, operator key missing or wrong, role mismatch, approval without human preview, observer outside agent, process/proc/env escape, absent OS primitives must fail closed, no archive of generated runs/keys.

### Task 1: provider / separated custody
Files: packages/integrations/text/src/custody.mjs and workflow.mjs, cli/text-preview.mjs, tests/protected-custody.test.mjs. Interfaces initializeProtectedTextWorkspace(root,targets,vault), roleProvider.sign(role,payload), operator review/approve/observe optional {operatorKeyDir} argument. Protected state marker, no vault path in run; agent key only.
- [x] Red tests for role custody and exact operator approval/observer with missing/wrong vault denial. Implement typed provider and protected workflow option, run green alongside Phase3 regressions.

### Task 2: rootless isolation
Files: packages/integrations/text/src/protected-launch.mjs (fixed sandbox command), scripts/protected-text-host.mjs (writer-only launcher), tests/helpers/protected-agent-probe.mjs, tests/protected-isolation.test.mjs.
- [x] Red Linux proof test checks sandboxed SDK actor key/path/proc/env/network/capability boundary and successful signed lifecycle; no OS settings changes. Explicit platform capability gate.
- [x] Implement fixed mount namespace launcher with network namespace, no host creds, no arbitrary command argument. Run green; confirm standalone writer no vault provision.
- [x] Document exact tested scope, role-only contract, failure modes, proof commands and next gate, update roadmap, run full regressions/lint/typecheck/build/audit/pack/demo and archive source only.


## Verified Linux completion, 2026-12-28
- Read-only feasibility probe: host uid/gid 1000, CapEff 0, NoNewPrivs 1, Seccomp 2; kernel 6.18.64, bubblewrap 0.12.0. Rootless unshare user/mount/PID succeeded. Direct bubblewrap --unshare-all failed loopback NETLINK_ROUTE setup; outer unprivileged user+network unshare followed by restricted bubblewrap succeeded (no external network interfaces, nested user namespaces disabled, no effective privileges).
- Task 1 red missing protected initializer, then four portable custody tests passed; startup invalid-agent-key regression failed before provider role pinning and then passed. Legacy workflow and actual SDK stdio regression passed. Provider supplies role-bound signed records, no private keys returned, operator vault outside generated run.
- Task 2 red missing protected launcher, then actual rootless process tree proof passed (not skipped). A follow-up trust-map write test failed before authoritative public read-only overlay and then passed: operator public trust map stays outside agent run, only that public file mounted read-only, writes/unlink denied. Confined SDK actor and descendants cannot read generated principal/observer private keys through known vault path, local run path or /proc/1/root, cannot write outside run, cannot access source mount or anchor as writable, no host env, CapEff zero, only lo network, nested userns denied. Direct protected operator calls without or with guessed inaccessible vault fail. Real MCP proposal and unauthorized apply refused; external operator exact preview and approval; confined apply INDETERMINATE and replay denied; external observation, confined verify VERIFIED. Missing/substituted public anchor and legacy protected launch rejected. Fixed actual writer-only SDK launcher test passed. Total 7 new tests, none skipped.
- Final npm test 136 passed, 0 failed, 0 skip (129 base + 7 new). npm run lint 47 files; typecheck, secret scan, existing web build, independent packed SDK installation/verification, original MCP demo and CLI verification passed. Registry npm audit --json returned 0 known findings. No dependency upgrade. git diff --check pass.
- Ruling: operator vault also holds authoritative PUBLIC trust map, launcher binds only that public file read-only over initial run copy and operator checks anchors match. Without this, an agent-writable trust map could substitute signers. Private vault never mounted.
- Ruling: protective test demonstrates real boundary of the confined synthetic SDK actor and its MCP descendants, not an actual Codex/Claude host or independent durable key-management service. The standalone wrapper launcher confines only the wrapper. No Windows account/settings changes or production access. Prior Windows/live model Phase3A evidence remains separately documented, not claimed for this proof.
