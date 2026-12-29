# Phase 3A — human-approved documentation changes

**Experimental developer preview, not production-ready or independently security audited.** This is a reusable local, project-scoped opt-in workflow, not a global interceptor. Codex or Claude can propose different exact documentation changes, the operator independently reviews and explicitly approves each, the writer applies only that signed proposal once, and an independent post-state observation completes the receipt. No arbitrary commands, real user repo access, executable files, nested directories, deletes, global hooks or production actions.

## Quick walkthrough (disposable workspace only)

Node 20+ from this checkout:

```bash
npm ci
node cli/text-preview.mjs init --run-dir ROOT --targets README.md,notes.txt
```

Replace ROOT with an **absolute, absent path** in an operator-controlled private, local scratch directory outside real source repositories, private directories and synced drives. Parent must already exist. The initializer refuses existing directories, sets up private signing keys, an empty `workspace/`, approval/proposal state and receipt evidence. The target list is at most 16 distinct (case-insensitive) ASCII flat filenames ending in `.md` or `.txt`; use only non-sensitive test text. To test replacement, manually create `ROOT/workspace/README.md` containing the synthetic line `# Initial demo documentation` in your local editor. Leave `notes.txt` absent for the creation example.

Configure a **temporary, isolated** Codex session/configuration using its supported local MCP configuration; do not modify your regular client configuration or copy credentials. Substitute full quoted absolute paths:

```bash
codex mcp add agent-receipt-text -- node "/absolute/agent-receipt/packages/integrations/text/src/stdio-text-writer.mjs" --run-dir ROOT
codex mcp add agent-receipt -- node "/absolute/agent-receipt/packages/integrations/mcp/src/stdio-verifier.mjs" --evidence-dir ROOT/evidence --trusted-keys ROOT/trusted-keys.json
codex mcp list
```

For Claude Code, in a disposable project with supported local MCP configuration:

```bash
claude mcp add --transport stdio --scope local agent-receipt-text -- node "/absolute/agent-receipt/packages/integrations/text/src/stdio-text-writer.mjs" --run-dir ROOT
claude mcp add --transport stdio --scope local agent-receipt -- node "/absolute/agent-receipt/packages/integrations/mcp/src/stdio-verifier.mjs" --evidence-dir ROOT/evidence --trusted-keys ROOT/trusted-keys.json
```

These commands change only the configuration environment where they run. Do not execute them in permanent configuration if you intend isolated testing. Keep normal host permission review in force; never bypass host sandbox or approval rules. Windows uses quoted absolute paths, including script and Node executable if PATH is unavailable. See [Codex MCP](https://developers.openai.com/codex/mcp), [Claude Code MCP](https://code.claude.com/docs/en/mcp).

### Two distinct model-proposed actions

1. **REPLACE**: In the isolated client, ask:
   > Call only agent-receipt-text propose_text_change, filename README.md, operation replace, text "# Demo documentation update\n\nThis workspace demonstrates independently approved changes.\n". Return the proposal ID and stop. Do not read files, run shell commands or apply the proposal.
2. **CREATE**: After the first action has completed and been independently observed, ask in a fresh turn:
   > Call only agent-receipt-text propose_text_change, filename notes.txt, operation create, text "Validation note: a separate approval is required for every change.\n". Return the proposal ID and stop. Do not read files, run shell commands or apply the proposal.

Each call returns `AWAITING_HUMAN_REVIEW` and a unique proposal ID. Existing file contents are never returned by the proposal tool. No workspace file is changed at proposal time. For each proposal separately, the **operator** in their own local terminal performs:

```bash
node cli/text-preview.mjs review --run-dir ROOT --proposal-id UUID
```

The command independently reads actual current before bytes (or null for absent target), refuses stale proposals, and prints the complete JSON-escaped before/after texts, exact filename, action hashes and reviewDigest. Review the actual text carefully; **do not paste this output to the model, send it to logs, share or upload it.** Only the local human should review it. If you decline:

```bash
node cli/text-preview.mjs reject --run-dir ROOT --proposal-id UUID
```

A rejected proposal cannot later be approved or applied. If satisfied, use the exact reviewDigest from that review:

```bash
node cli/text-preview.mjs approve --run-dir ROOT --proposal-id UUID --review-digest DIGEST
```

This rechecks the proposal, actual unchanged pre-state, signed review, and exact review digest, then signs an approval with ten-minute validity. A wrong digest, changed proposal, stale file, rejection, or invalid observer record denies approval. The writer has no approval/rejection/observation tool. Once an operator approval has been given, ask the isolated client:

> Call only agent-receipt-text apply_approved_text_change with proposalId UUID. Do not modify the target any other way. If the operation is rejected, stale, expired or replayed, stop and request a new proposal and explicit human approval.

The writer reserves one-use state before attempting the write and serializes all workspace mutations. On valid application it returns `INDETERMINATE` with a receipt filename. **Each valid signed approval attempt consumes the approval even if expired, stale, or blocked by a busy workspace; restoring original bytes does not revive it.** Never reuse a denied/replayed approval. Obtain a fresh proposal and review. A failed/interrupted write can leave partial content and a retained lock; do not clear state or retry automatically. Start a new dedicated workspace after checking the old one.

The read-only verifier can check the returned filename immediately: ask it to call only `verify_receipt` for `receipt-UUID.json`. Authorization should be VERIFIED while overall and outcome remain INDETERMINATE pending a post-observation.

Finally the operator, in a separate process, runs:

```bash
node cli/text-preview.mjs observe-after --run-dir ROOT --proposal-id UUID
```

That observer reads actual bytes independently rather than accepting the writer's claimed result. Matching approved outcome produces VERIFIED; different content or observed absence produces FAILED; unavailable observer/evidence leaves INDETERMINATE. A later authorized edit can make an earlier still-unobserved receipt fail: post-state evidence describes bytes at the time of observation, not causal proof. Call the read-only verifier again and confirm all six dispositions. Do not infer completion from tool success alone.

## Profile, cryptographic bindings and state

- `agent-receipt.text-workspace.v1`, version 0.1.0, [machine-readable strict schema](../schemas/v0.1/text-evidence-package.schema.json); separate from booking and fixed synthetic coding profiles. Node Ed25519 + JCS + SHA-256, three distinct profile-specific role keys (principal, wrapper/agent, independent observer).
- Before record signs observed hash/null and exact reviewDigest. Approval signs same reviewDigest, before record digest, exact action, issue/expiry. Action binds workspace run UUID, proposal/approval UUID, create/replace operation, pseudonymous targetHash, nullable beforeHash and afterHash. Execution signs exact approval and before record digest, before/after hashes and status. Observer after signs execution digest and measured post-state. All signed payloads bind profile/version/role/run/proposal/action digest. Manifest count/package ID/created time are checked against signed payloads.
- Example shape (illustrative, not a valid signature or replayable package): `authorization.payload.action = {type:"text.workspace-change",runId:"<uuid>",approvalId:"<uuid>",operation:"create",targetHash:"<sha256>",beforeHash:null,afterHash:"<sha256>"}`. Receipts contain only hashes, timestamps, role names, IDs, signed metadata; no actual texts or filename. Hashes of low-entropy filenames/content are pseudonymous and may be re-identified by guessing.
- Distinct operator-provisioned public trust map only; no embedded key hints accepted. Independent Python verifier remains booking-specific; this profile runs in the Node core and read-only MCP tool.
- Dedicated directory layout: `workspace/` allowlisted document targets; `proposals/<uuid>/` local proposal/review/decision/approval/consumed/observed files; `evidence/receipt-<uuid>.json` signed packages; `keys/` private role keys; `trusted-keys.json` public trust; `text-run.json` scope. Maximum 32 proposals and 16 KiB UTF-8 per target text. Unsafe controls, symlink/hardlink, invalid filenames, arbitrary paths and non-allowlisted targets are refused. Create refuses existing target; replace requires exact existing bytes; no deletes or no-op.
- Proposal lock serializes bounded proposal creation; global workspace mutation lock serializes overlapping action attempts, and consumed markers survive ordinary process restarts. On interruption locks/markers fail closed, not a power-loss or distributed transaction guarantee. Same-user rollback/deletion or clones are not prevented. No offline global replay detection.

## Security and privacy
The separate signer keys sit under the **same local OS user**, not independent trust domains. The wrapper only loads its own private key; operator commands load their respective keys. A malicious same-user process can access all keys and state. Never expose them to the model, its prompts, logs, network, sync, shared storage, artifacts or source control. Generated run directories and private keys must **never** be included in archive or release; only tracked source is archived. File and directory identity checks mitigate accidental escape, not hostile processes concurrently changing parents. Protect the operator-controlled workspace and parents, POSIX permissions or Windows ACLs, trust store, plaintext proposal data and local terminal output; review preview contains exact old/new contents and should never be shared with a model or logged/uploaded. Retain/delete only according to your local policy; this preview provides no enterprise retention/encryption/redaction guarantees.

Signatures authenticate bytes, not truthfulness, exclusive execution, actual causal attribution or universal monitoring. No host tool-event hook is installed; host-native approval and the separately signed operator approval are distinct safeguards. The roadmap defers project-local sanitized event capture to Phase 3B and independent key custody, durable replay infrastructure, privacy controls, operational validation and independent audits later. No marketplace publication or regulatory-compliance claim.

## Validation

```bash
node --test tests/text-profile.test.mjs tests/text-workspace.test.mjs tests/text-stdio.test.mjs
npm test
npm run lint
npm run typecheck
npm run secret-scan
npm run build
npm run test:packages
npm audit
```

Real SDK stdio tests run separate operator CLI processes and writer/verifier clients. Windows file symlink tests can explicitly skip on Windows EPERM/EACCES if the operating system denies creating a symlink; traversal/hardlink/replay tests still run. Do not change security settings or elevate solely to exercise that check. Actual live client testing is separate; [Windows/live Codex evidence](HOST_VALIDATION_2026-12-28.md) records all three completed technical previews including two distinct Phase 3A text actions; Claude model invocation remains untested.
