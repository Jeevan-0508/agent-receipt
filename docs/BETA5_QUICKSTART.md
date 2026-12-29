# Agent Receipt beta.5: install, verify, review and audit

This is a local, opt-in developer/pilot preview. No service is started and no credentials are created by installing the Codex plugin. Use a disposable workspace and synthetic data first. Node 22–24; Windows for the read-only verifier, Linux/WSL for protected action and authenticated pilot. Python 3.12 is optional for historical independent booking vectors.

## 1. Install source or download the local plugin

```sh
git clone --branch release/beta5-codex-preview https://github.com/Jeevan-0508/agent-receipt.git
cd agent-receipt
npm ci --ignore-scripts
npm test
npm run build
```

The branch is the beta.5 preview. If this branch is subsequently merged/released, prefer the release branch or tag with the exact documented archive digest.

Download the [local plugin ZIP](../release/artifacts/agent-receipt-codex-local-plugin-beta5.zip). SHA256: `b017614a5980a9d5935d4de1e10bfbcae5547af88fde06ce722b847352451183`. Unzip it into a private directory. It contains a separate exact [beta.5 Linux runtime ZIP](../plugins/codex-marketplace/agent-receipt-local-pilot-0.1.0-beta.5-linux.zip), SHA256 `321ef98f5947a08f5f8dd0bbcb32e126867b3cea53d12977056bf27aeb83c8a4`. Extract runtime separately, verify its manifest before installing locked dependencies:

```sh
node scripts/release-manifest.mjs verify .
npm ci --omit=dev --ignore-scripts
npm audit --omit=dev
```

See the [plugin guide](../plugins/codex-marketplace/README.md) for exact Linux and PowerShell commands, configuration, updates and removal. Default plugin declarations contain no MCP server. Only configure absolute local paths you explicitly select.

## 2. Verify evidence (read-only Codex plugin or standard MCP)

For synthetic example evidence (not a real purchase), run the demo command in a dedicated writable synthetic working directory using the extracted runtime's absolute CLI path:

```sh
node /absolute/beta5-runtime/cli/receipt.mjs demo
```

Copy the generated `examples/travel-booking/package.json` into a dedicated evidence directory as `receipt.json`. For synthetic demo only, use the separately generated `trusted-keys.json` as the trust anchor. A real operator must provision the public trust map independently, not derive trust from embedded key hints. From the extracted plugin marketplace root:

```sh
node configure.mjs verify --node /absolute/node --runtime /absolute/beta5-runtime --evidence-dir /absolute/selected-evidence --trusted-keys /absolute/independent-trusted-keys.json
codex plugin marketplace add .
codex plugin add agent-receipt@agent-receipt-local
codex plugin list
```

Open new Codex session and ask it to call `verify_receipt` on `receipt.json` and report each disposition. Tampered receipt should fail; missing or unsupported evidence is NOT_CHECKED. [Manual stdio setup, including Claude Code](LOCAL_VERIFIER_PREVIEW.md) is supported at MCP protocol level. Native Codex scoped invocations were observed; native Claude model invocation has not been tested. There is no verified Claude-specific marketplace plugin.

## 3. Optional approved-action workflow (Linux/WSL)

Use the [local pilot service](LOCAL_PILOT_SERVICE.md) guide; it documents fresh broker, explicit trusted configuration, synthetic state, TLS, roles and exact API. For a qualified Windows environment, use Ubuntu WSL2 and Node 22/24 within WSL; follow the [local deployment boundary](LOCAL_DEPLOYMENT_REFERENCE.md). Do not install dependencies into a user's real repo or mount private service data into a model process. Establish a separate agent-only Linux execution identity, pinned TLS CA and independently provisioned short-lived agent bearer file. The optional WSL action marketplace plugin is intentionally separate and requires explicit configuration as described in the [plugin guide](../plugins/codex-marketplace/README.md); underlying WSL tool path was tested, but the optional Windows marketplace installation itself was not tested. No plugin automatically creates accounts, provisions secrets or starts services.

The exact workflow is: agent proposes one allowlisted text change → independent observer checks Before → principal sees exact proposed bytes and separately signs fresh approval → scoped agent application under normal host approval policy → independent observer checks actual After bytes → deterministic verifier and signed audit. INDETERMINATE until independent observation. Denials are not bypassed. Stale/revoked/replayed grants cannot mutate; uncertain transport or publication requires reconciliation, never automatic retry. [Recovery](PILOT_RECOVERY_AND_READINESS.md) preserves historical evidence only and creates a fresh run; active ledger rollback is prohibited.

Use [Keycloak live introspection](KEYCLOAK_LIVE_INTROSPECTION.md) and [external software signing custody](EXTERNAL_AUDIT_SIGNING.md) to reproduce the explicit optional genuine local provider proofs. Those modes require independent operator provisioning, pinned official releases, exact role policies, and fail closed. No production IdP/HSM/real customer secrets supplied.

## 4. Audit, verify, remove

Build opens the original simulated booking workbench separately from the [offline audit dashboard](OFFLINE_AUDIT_DASHBOARD.md). [Signed audit snapshots](SIGNED_PILOT_AUDIT_SNAPSHOT.md) require independently pinned public anchors; unsigned summaries are unauthenticated. No private keys in browser. For removing plugins, use `codex plugin remove agent-receipt@agent-receipt-local` and optionally `codex plugin remove agent-receipt-action@agent-receipt-local`; then `codex plugin marketplace remove agent-receipt-local` if no other package needs it. Stop any pilot service you explicitly started.

[Current validation](BETA5_VALIDATION.md) and [release gates](RELEASE_CANDIDATE_CHECKLIST.md) state exactly what passed and what remains unproven.
