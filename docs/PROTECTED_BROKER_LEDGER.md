# Phase 4B — protected reservation ledger and constrained executor

**Linux disposable technical proof, not a production service or enterprise security audit.** Phase4A protected operator keys from the confined actor, while the actor still had writable access to its run directory, own execution signer and consumed markers. Phase4B moves the entire execution workspace, agent key, proposals/approvals, ledger, locks and receipts outside the actor mount. A trusted broker communicates with a confined SDK actor through one fixed private crossed stdio MCP channel; no public socket/server, arbitrary command execution or signing endpoint.

## Trust boundary and design

| Component | Responsibility |
|---|---|
| Confined actor (tested SDK stand-in) | Read-only known source/runtime/deps and isolated proc/dev/tmp/network; no mount of run, vault, keys, ledger, evidence or target files. Only MCP request/response pipes to broker. |
| Trusted operator-owned broker process | Holds run filesystem access, agent signing provider, authoritative configured public trust, scoped proposal/approval checks and protected ledger. Validates exact signed approval, reserves once durably, writes only approved allowlisted document bytes. |
| Operator principal and observer | Separate private vault outside broker run, as Phase4A. Operator reviews exact before/after text and digest, grants fresh one-use approval, independently observes actual post-state. Broker receives only public trust map path, not private vault signing keys. |
| Receipt verifier | Existing text-profile cryptographic verifier unchanged; broker-specific read-only ID query additionally checks protected reservation matches exact grant, review, action, workspace and proposal. Independent operator observer also requires matching reservation. |

The broker only exposes three tools:
- propose_text_change(filename, operation, text): bounded flat allowlisted .md/.txt proposal, no target mutation, returns opaque proposal ID.
- apply_approved_text_change(proposalId): no arbitrary path/text/command; requires an exact fresh signed operator approval, one-use reservation, unexpired window and matching actual pre-state.
- verify_text_receipt(proposalId): bounded ID-based read-only verification and matching protected ledger check; no raw receipt, arbitrary paths or signer material.

The official MCP stdio transport is configured with a 128,000-byte input buffer ceiling, strict schemas and the existing 16 KiB text limit, maximum 32 proposals and flat allowlist. Oversized frame rejected before a following valid initialization can proceed. No unrestricted signing endpoint or generic exec/tool proxy, no network listener, no automatic approval.

## Durable reservation and interruption semantics

Each broker-mode run includes a protected ledger/ directory with exclusive consumed-UUID.json markers. Marker content binds broker ledger version, run ID, proposal ID, exact signed approval digest, review digest and action digest. Reservation succeeds only after exclusive creation, file sync and parent-directory sync. It occurs **before time/pre-state checks, durable mutation lock and any target write**, once the signed grant has been verified, so stale/expired/busy valid attempts consume approval and cannot revive.

Mutation lock creation also syncs file and directory. Receipt/proposal/approval state and create/replace evidence updates are synced with directory entries in broker mode. Initialization syncs role/key/root directories and parent. A crash or uncertain write leaves consumed marker and, when needed, durable lock; no auto-cleanup and no automatic retry. A separate process test reserves an actual valid grant and lock, then exits before mutation; restart refuses the reserved proposal and a fresh overlapping approval is consumed but fails closed due to held lock. Operator may inspect results and initialize a new disposable run; never delete markers to force execution.

Read-only broker verification and independent observer deny a missing/mismatched protected reservation even if receipt signature data otherwise fits. Existing core standalone text-profile validation remains signature/evidence verification, not a claim that external ledger remained intact. The ledger is exclusive append-only **by trusted broker protocol and outside actor mounts**, not tamper-proof against host admin, trusted broker compromise or operator rollback. File/directory sync provides process-crash/restart and filesystem-durability behavior subject to OS/filesystem/storage assumptions; not a hardware power-loss/distributed exactly-once guarantee. Phase 6C adds operator-only per-grant revocation before consumption (see below); rejection before approval, invalid and expired grants denied. A general authenticated revocation/key lifecycle service is a future gate.

## Setup and proof

Linux only, using existing unprivileged user namespaces and bubblewrap prerequisites (no sudo or settings changes). See [Phase4A](PROTECTED_CUSTODY_PREVIEW.md). This broker mode is deliberately not mountable by Phase4A writer-only launcher; ordinary legacy writer also refuses it.

From checkout:

```bash
npm ci
node --test tests/broker-ledger.test.mjs tests/broker-isolation.test.mjs
```

The actual isolated SDK actor test uses a fixed trusted broker process, pipes actor stdout to broker stdin and broker stdout to actor stdin, and only emits synthetic test statuses outside the protocol. No run/vault mount is passed to the actor. On verified Linux host it actively attempts known generated key/target/approval/ledger paths, proc root aliases, direct target restoration, marker unlink and unlisted target creation, all denied. It checks read-only code mount, no inherited host environment, zero effective capabilities, only loopback network, nested user namespace creation denied. Agent proposes synthetic replacement; unauthorized apply denied and target unchanged. External operator CLI reviews and signs; two concurrent actor MCP apply requests result in exactly one actual write, receipt INDETERMINATE, replay denied. After independent observer, fresh broker verifies VERIFIED. Controlled trusted harness restores pre-state and fresh broker still denies old approval. Separate invocation interruption test and expired signed approval test demonstrate durable reservation fail-closed. Logs contain no actual user data or generated private keys.

To configure a new disposable broker run, choose new absolute sibling directories RUN and VAULT outside source and system mounts, with existing private parent:

```bash
node cli/text-preview.mjs init-broker --run-dir RUN --targets README.md,notes.txt --operator-key-dir VAULT
```

Use a manually seeded synthetic README in RUN/workspace (not a real repo). Operator-controlled broker command:

```bash
node packages/integrations/text/src/stdio-broker.mjs --run-dir RUN --trusted-keys VAULT/trusted-keys.json
```

Connect via a private stdio channel to a properly confined agent identity/process tree **without mounting the run or vault**. The test harness provides exactly such an SDK actor demonstration; this command alone does not confine a parent Codex/Claude process. A same-user unconfined native host can still read operator-owned workspace and keys; do not make enterprise security claims based on an unconfined MCP host connection.

Operator reviews and approves each returned proposal ID separately:

```bash
node cli/text-preview.mjs review --run-dir RUN --proposal-id UUID --operator-key-dir VAULT
node cli/text-preview.mjs approve --run-dir RUN --proposal-id UUID --review-digest DIGEST --operator-key-dir VAULT
node cli/text-preview.mjs observe-after --run-dir RUN --proposal-id UUID --operator-key-dir VAULT
```

Only the operator should run review and approve; inspect exact raw old/new preview locally, never paste it into agent chat, logging or uploads. Operator invokes independent observation after authorized broker apply. Broker's verify_text_receipt uses proposal ID only; until observer, outcome INDETERMINATE. If denial/expiry/stale/replay occurs, get fresh proposal and separately signed approval; no automatic retry. Keep host approval/sandbox settings unchanged.

## Limitations and next roadmap gate

This establishes a real restricted SDK-process boundary in the tested Linux VM, not native Codex/Claude or Qwen model-host confinement and not a production key service. The trusted external broker and operator share host identity and can access run state; a malicious host/admin/trusted broker, kernel compromise, storage rollback or clone is outside boundary. No HSM, external identity/authentication, enforceable production role custody, general key revocation or retrospective revocation, distributed transaction, centralized retention/privacy, nonrepudiation or universal monitoring. No Windows account creation, OS changes, public network service or publication. All generated private keys and run directories remain private and must never be archived.

Next: controlled OS/service identity boundary for the entire actual model host, protected operator authentication and revocation, provider-independent host/adapter reliability (verify with more than one distinct foundation-model family and actual native clients), durable operational replay controls beyond local disk, redacted event context and external security review before enterprise pilot. Deterministic receipt verification, not model judgment.

## Phase 6B: protected atomic replacement and uncertain-run inspection

For protected Linux broker **replace** only, the broker opens and checks the existing target identity and exact approved pre-state, then stages new bounded bytes in a randomly named exclusive temp in the same protected directory. It fsyncs and reads back the temp, rechecks original identity and bytes, staged identity and grant trust/time, atomically renames, syncs the directory and reads back exact target bytes. It retains the consumed grant before any mutation. Execution evidence is signed and committed separately; it is not transactional with filesystem state. If an exception occurs after a possible atomic rename but before the receipt commit, it leaves partial receipt and held lock rather than fabricating completed or failed execution. Ordinary previews retain legacy behavior; protected create was not part of Phase 6B and receives separate atomic publication in Phase 6C below. No hostile same-UID host or hardware/power-loss guarantee.

Actual disposable Linux child process termination tests (exit code 79, no unwind) cover: after temp synced and checked (exact old bytes, orphan temp), after rename before directory sync (exact new bytes), after execution signed but before receipt commit (exact new bytes, no execution receipt), and after durable execution receipt commit before lock release (exact new bytes, signed execution receipt). All retain reservation and lock, replay denied even after restoring original bytes. Partial receipt remains INDETERMINATE. Only the committed execution case permits a separate operator to observe actual bytes and complete VERIFIED; no inferred execution from bytes. Tests also cover trust/pre-state drift, post-rename exception, missing/corrupt reservation and normal no-orphan/lock release.

An operator can **inspect, not repair**, a protected run using:
```sh
node cli/text-preview.mjs inspect-reconciliation --run-dir "/absolute/synthetic/run" --proposal-id "<approved-id>" --operator-key-dir "/absolute/synthetic/vault"
```
Requires protected broker mode and authoritative operator vault; outputs only BEFORE/AFTER/OTHER/ABSENT, reservation ABSENT/PRESENT_VALID/PRESENT_INVALID, lock PRESENT/ABSENT, actual receipt disposition where verifiable, and no automatic recovery. A matching observed hash alone does not establish causality or execution. If any state is unclear, stop, quarantine disposable run, preserve local evidence under operator retention policy, and provision a fresh workspace and distinct human approval. Do not remove ledger/lock, resurrect approval, relabel receipt, or auto-retry. No recovery/repair endpoint, no model exposure of raw operator data.

## Phase 6C: protected atomic creation and signed pre-consumption revocation

For protected Linux broker **create**, exclusive same-directory staging bytes are verified and file-synced, absence checked, trust and time checked immediately before `link(temp,target)`, an atomic no-replace operation on this Linux filesystem. Unlink the staging alias, fsync directory, confirm exact target bytes, then sign and commit execution receipt. A collision, including at the last possible pre-publication moment, cannot overwrite an existing target. Process interruption tests before publication, immediately after link, before receipt commit, and after receipt commit prove absent or complete new bytes in the exercised cases, retained consumed slot and lock, denied restart/replay. Between link and unlink, both names alias the synced complete inode. The existing guarded reader intentionally rejects multi-link files, so inspection returns UNAVAILABLE and operator must quarantine manually; no auto-unlink or receipt fabrication. After committed execution, a separate operator can observe and verify as before. Ordinary nonbroker paths still use legacy writes.

For revocation of a signed approved **not yet consumed** grant, the operator obtains the exact `approvalDigest` displayed in protected broker approval output and explicitly runs:
```sh
node cli/text-preview.mjs revoke --run-dir "/absolute/synthetic/run" --proposal-id "<id>" --approval-digest "<exact-grant-digest>" --operator-key-dir "/absolute/synthetic/vault"
```
The protected CLI validates exact approved proposal, signed grant and review, principal role and authoritative trust, then creates a distinctly typed principal-signed ledger-only event `agent-receipt.broker-revocation.v1`, with ID, role, time and binding of run/proposal/action/review/grant digests. It competes atomically for the **same exclusive durable slot** as apply-consumption. If revocation wins, apply cannot proceed; if consumption wins, revoke fails and never retroactively changes signed execution evidence. A valid revocation is independently classified REVOKED by operator inspection. Wrong digest, absent vault, tampered/copied marker, concurrent apply and restart tests enforce fail-closed behavior; missing/corrupt marker never grants authority through inspection. Partial slot is not repaired. This is not a general key registry, revocation feed, external identity/authentication, remotely enforced revocation, proof against operator tampering/rollback, or retrospective cancellation. No model-visible revocation tool exists.

Remaining gates: native whole host confinement; independently authenticated identities and lifecycle revocation; actual power-loss and storage assumptions; external review, operational privacy/retention, user pilots and publication approval.
