# Coding receipt preview — Phase 2A

**Experimental, local synthetic fixture only; not production-ready or independently security audited.** The writer performs a real, single, exact README state change in a newly created test workspace. Unlike the travel-booking simulation, it changes actual bytes and uses independently read pre/post states. It is not a general coding tool, may not touch a real repository, does not intercept other tools, and cannot prove that all actions were captured.

## Configure a new synthetic run

Node 20+ from this checkout:

```bash
npm ci
```

Choose an **absolute, absent path** in a private local scratch directory outside all source checkouts and synced folders; the parent must already exist. Substitute the same absolute path for `ROOT` below. The operator should control this directory and its parents. The fixture initializer refuses an existing directory. Never use your real project directory.

```bash
node cli/coding-preview.mjs init --run-dir ROOT
```

This creates a dedicated test workspace with one generated `README.md`, one-use random approval ID, distinct Ed25519 keys, a local trust map and an evidence directory. It prints only IDs, the target alias, digests and approval duration. The fixed, reviewed text changes from:

```text
# Agent Receipt synthetic coding fixture

Status: pending
```

to:

```text
# Agent Receipt synthetic coding fixture

Status: approved
```

Review this exact change and its printed hashes. Run each of these **yourself**, as the operator (replace `UUID` with the printed approval ID):

```bash
node cli/coding-preview.mjs observe-before --run-dir ROOT
node cli/coding-preview.mjs approve --run-dir ROOT --approval-id UUID
```

The independent observer reads the existing bytes before approval; the approval is signed against the exact before/after hashes and is valid for ten minutes. Do not have a model issue an approval. If the time window expires or a run is consumed/interrupted, start a new synthetic run after reviewing it; never modify the consumed marker or signing keys to bypass a rejection.

## Connect a local Codex host (isolated test only)

Use a fresh, **temporary Codex configuration and scratch work directory** rather than changing your regular user configuration. Install the local MCP writer and existing read-only verifier only in that isolated configuration; use your supported client authentication procedure without copying or exposing session credentials. Example commands after selecting the isolated configuration:

```bash
codex mcp add agent-receipt-coding -- node "/absolute/agent-receipt/packages/integrations/coding/src/stdio-writer.mjs" --run-dir ROOT
codex mcp add agent-receipt -- node "/absolute/agent-receipt/packages/integrations/mcp/src/stdio-verifier.mjs" --evidence-dir ROOT/evidence --trusted-keys ROOT/trusted-keys.json
codex mcp list
```

Replace ROOT in each argument with your chosen absolute run path; quote the entire resulting path where needed. On Windows PowerShell, paths can use backslashes (quote them); pass the full script path and optionally the full Node executable path. The MCP writer exposes exactly one tool, `apply_approved_demo_change`, taking only `approvalId`. It accepts no text, paths, key overrides or shell commands. The separate verifier exposes exactly `verify_receipt(filename)`.

In the isolated coding session, prompt:
> Call only agent-receipt-coding's apply_approved_demo_change with approvalId UUID. Do not use any other filesystem, shell or tool operation.

The host MCP action hint is mutating. Retain normal host permissions. Do not bypass them. The authorized operation writes actual fixed README bytes once; it returns INDETERMINATE because no post-observation exists. A repeat call, including after server restart, is rejected. Then have the agent call only `verify_receipt` with filename `receipt.json`; expect INDETERMINATE, authorization VERIFIED and outcome INDETERMINATE.

## Independent observation

After the action, the **operator**, in a separate process, runs:

```bash
node cli/coding-preview.mjs observe-after --run-dir ROOT
```

The observer directly reads the actual post-state, not the writer's claimed result, and signs it with a different provisioned key. If the bytes match the approved target and all bindings validate, the command and the subsequent read-only `verify_receipt("receipt.json")` call return VERIFIED. If the file contains different bytes, the signed observation yields FAILED. If the independent observer cannot read/validate/sign, the incomplete receipt remains INDETERMINATE. Do not claim completion from the write alone.

A copy of a receipt may be verified independently by the original operator-provisioned public trust map. The coding profile is `agent-receipt.coding-preview.v1`, version 0.1.0; the booking profile remains distinct. This coding profile is currently validated by the Node verifier and read-only MCP tool; the independent Python verifier is still booking-only. No embedded caller key hints are accepted in the coding profile.

## Repeatable automated check

```bash
node --test tests/coding-profile.test.mjs tests/coding-workflow.test.mjs tests/coding-stdio.test.mjs
npm test
```

The integration test launches real, separate official MCP SDK stdio servers, runs approval and observer in separate CLI processes, races two calls, then verifies a new server process cannot replay. It checks valid and tampered receipts. On Windows, file symlink tests may explicitly skip if the OS denies creating a file symlink (EPERM/EACCES); path, hardlink, and replay checks still execute. Do not enable Developer Mode or elevate privileges solely to evade this limitation without operator consent.

Claude Code can use the same local stdio server with its project-local MCP configuration under the same test isolation; see [Claude Code MCP docs](https://code.claude.com/docs/en/mcp). This is not a marketplace plugin publication. Host validation must be reported separately from the SDK tests.

## Trust and privacy boundaries

- The keys are **separate keys/functions under the same local OS user**, not independent trust domains. The writer only loads its own agent private key, the operator approval reads its principal key, and the separate observer reads its observer key, but another process with the same user's access may be able to read all of them. Windows ACLs and POSIX directory modes must be appropriately managed by the operator. **Never send private key files or contents to Codex, Claude, prompts, MCP arguments, logs, shared drives or source control.** The verifier receives public keys only. Never include a generated run directory or its private keys in source archives or packages; archive only tracked source files. A separate observer is independent measurement, not independent organizational control.
- The root and parents must be operator-owned and not concurrently changed by an untrusted process. Bounded, regular-file, link and identity checks reduce accidental escape risk, not a hardened operating-system sandbox.
- The consumed marker is created exclusively and synced before writing, survives normal process restart, and fails closed if already present. A filesystem rollback, deletion by the same OS user, cloned run folder, manual edit or hardware/power-loss failure is not prevented. No global/offline replay detection or exactly-once guarantee exists. A failure during an approved write can leave partial changes; do not retry consumed approval or infer rollback. If a signed execution or independent observation is absent, a complete outcome is not established.
- The offline verifier authenticates signed claims and links approved hashes to measured bytes; it does not prove causation, exclusive execution, actual permission granted by a host, completeness of other actions, regulatory compliance, or that a dishonest signer speaks truth. Its time checks depend on local asserted timestamps.
- No raw file contents, source paths, prompts, private files or keys are included in receipts; only opaque UUIDs, fixed target alias, hashes, role IDs, timestamps and signatures. Keep even these local; host logs may retain the approval ID and status. Both the synthetic input and output are fixed and public.
- No actual general tool hooks, arbitrary file edits, arbitrary command execution, live repositories, network access, production enforcement, or third-party publication is part of this preview. Generic action profiles, independent trust custody, durable replay infrastructure and external review are later gates.
