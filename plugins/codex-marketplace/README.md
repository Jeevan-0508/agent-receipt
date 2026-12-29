# Agent Receipt · Codex local developer preview (0.1.0-beta.5)

**A genuine installable local Codex marketplace bundle, not a public marketplace publication or enterprise certification.** Two separate opt-in plugins:

- `agent-receipt@agent-receipt-local`: read-only verification of signed evidence in one explicitly selected directory against an independently provisioned trusted public-key file. No action tools.
- `agent-receipt-action@agent-receipt-local`: optional separately configured WSL agent-only bridge to an already running operator-controlled local pilot. No approval, observer or audit tools, private keys or general file access. Do not install unless intentionally testing the scoped action workflow.

Both shipped MCP configurations are empty by default. Installing the unconfigured plugin loads only metadata and skill guidance; there is no MCP server, automatic service, scan, hook, startup script, credential, or default directory. The configurator writes only the selected plugin's local marketplace `.mcp.json`; it does not edit Codex config or install anything. An installed plugin will use the configured source copy captured in its local cache. Reconfigure the source, then remove/re-add that plugin if settings change.

## 1. Prepare the exact beta.5 runtime

Unzip the supplied `agent-receipt-local-pilot-0.1.0-beta.5-linux.zip` into a separate private folder (the runtime contains portable JS verifier and Linux pilot service). Verify the archive SHA256 before extracting:

`321ef98f5947a08f5f8dd0bbcb32e126867b3cea53d12977056bf27aeb83c8a4`

Linux: `sha256sum agent-receipt-local-pilot-0.1.0-beta.5-linux.zip`

PowerShell: `Get-FileHash .\agent-receipt-local-pilot-0.1.0-beta.5-linux.zip -Algorithm SHA256`

In the extracted runtime folder, using installed Node 22–24:

```sh
node scripts/release-manifest.mjs verify .
npm ci --omit=dev --ignore-scripts
npm audit --omit=dev
```

This explicit install is the only dependency step; the plugin itself installs no runtime. Windows native read-only verifier can use the JS runtime with Node installed; native beta.5 verification was historically tested on Windows, but this marketplace installation was actually tested in Linux. The full protected pilot requires Linux/WSL. Do not treat manifest/checksums as publisher identity or security certification.

## 2. Configure and install read-only verification

Obtain the trusted public-key map from an independent trusted operator, never from untrusted receipt hints. Select a dedicated evidence directory (not the whole drive). Configure absolute paths from the marketplace folder:

```sh
node configure.mjs verify --node /absolute/node --runtime /absolute/extracted-beta5 --evidence-dir /absolute/selected-evidence --trusted-keys /absolute/independent-trusted-keys.json
codex plugin marketplace add .
codex plugin add agent-receipt@agent-receipt-local
codex plugin list
```

PowerShell example replacing illustrative paths with the actual installed files:

```powershell
node .\configure.mjs verify --node 'D:\tools\node.exe' --runtime 'D:\AgentReceipt\beta5-runtime' --evidence-dir 'D:\AgentReceipt\selected-evidence' --trusted-keys 'D:\AgentReceipt\trusted-keys.json'
codex plugin marketplace add .
codex plugin add agent-receipt@agent-receipt-local
codex plugin list
```

This writes a fixed native Node MCP launch command with exactly two operator-chosen paths; the configurator requires the beta.5 release manifest hash and every listed runtime file hash before generation. The verifier still enforces filename, size, profile and trust checks on launch/use. Missing paths or missing runtime/deps prevent configuration/startup. No token, private key or user data is bundled. Launch a new Codex session after installation and ask: “Use the Agent Receipt verifier to verify `receipt.json`. Report each verification disposition.” If the tool is unavailable, inspect the installed configuration and missing prerequisites; do not broaden access. A tool call is not a guarantee of factual truth or all activity monitoring.

## 3. Optional agent-only WSL action plugin (separate install)

Only for a deliberately provisioned, separately administered local pilot. Start the pilot yourself under a dedicated service identity and design a separate least-privilege agent execution identity with only the agent bearer, pinned CA and public auth policy. The existing beta.5 guide inside the runtime explains exact roles/approval and operator-reviewed state. The plugin never creates accounts, provisions keys, starts a pilot, or requests tokens. Keep the agent config and token in a private Linux directory inaccessible to the model's wider process as appropriate. Independently validate the Linux runtime hash before configuring. Native Codex→WSL tool and separate approval/observer/audit behavior was historically verified with beta.5 (see evidence below); the optional Windows marketplace configuration itself has not been installed/tested on the user's laptop.

Example PowerShell (edit all explicit Linux paths, distro, and identity; no sample credentials provided):

```powershell
node .\configure.mjs wsl-action --wsl 'C:\Windows\System32\wsl.exe' --distro 'Ubuntu-24.04' --user 'receipt-agent' --linux-node '/absolute/agent/node' --linux-runtime '/absolute/verified-beta5' --client-config '/absolute/private/agent-client.json'
codex plugin marketplace add .
codex plugin add agent-receipt-action@agent-receipt-local
codex plugin list
```

Forbid root, arbitrary command/URL, additional tools, token in argv, and broad workspace state. WSL action mode is intentionally unavailable on Linux (use the documented beta.5 manual stdio launch there); the configurator does not read or verify Linux paths from Windows. The bridge validates the explicit private config, agent role token and pinned TLS at runtime; if unavailable it fails closed. It exposes only `propose_text_change` and `apply_approved_text_change`. Host approval policy remains authoritative. Never bypass it; proposal requires separate human exact review and explicit signed approval; apply only the exact approved ID; INDETERMINATE needs an independent observer. Uncertain transport outcome requires reconciliation, never retry/regenerate approval. Whole Windows host isolation not established by Linux UID separation; Windows/WSL administrator remains trusted.

## Remove or update

```sh
codex plugin remove agent-receipt@agent-receipt-local
codex plugin remove agent-receipt-action@agent-receipt-local
codex plugin marketplace remove agent-receipt-local
```

Do not remove the marketplace if you are still using one of its plugins. Configuration and installation are explicit; no hidden automatic changes. For review/test only you may use an isolated `HOME` and `CODEX_HOME`. This package is not published to the public OpenAI plugin directory, not submitted for review, and not a verified Claude plugin.

## Evidence and scope

Actual official Codex CLI local marketplace format: tested `marketplace add`, `plugin add` and `plugin list` in disposable HOME/CODEX_HOME. Both default plugins installed with exact empty MCP server declaration. Configured verifier installed from separate disposable copy, its installed cache MCP command used by genuine SDK stdio: good VERIFIED, tampered FAILED, traversal/missing NOT_CHECKED. No native model call made for package test; prior actual beta.5 model tool and WSL action proofs separately established. Optional Windows action plugin default installed inert but actual WSL configuration not tested as a plugin installation. No global user installation or public marketplace listing. Prior beta.5 source full 240/240, isolated release 12/12, genuine Keycloak/OpenBao 4/4; native Windows Codex→WSL independent approval/observer signed audit VERIFIED and replay denied, read-only host refusal also proven. Those are scoped local evidence, not production deployments or independent enterprise assessment.

Official package/marketplace references: [OpenAI plugin packaging](https://developers.openai.com/plugins/build/plugins), [desktop-only plugin guidance](https://developers.openai.com/plugins/deploy/desktop-only). Compatibility manifest chosen because current Codex's documented `.codex-plugin/plugin.json` fallback and actual CLI support it; no claim of universal Agent Plugins format support.
