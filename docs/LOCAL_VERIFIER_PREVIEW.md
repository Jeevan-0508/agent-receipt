# Local MCP verifier — technical preview

Agent Receipt exposes a read-only local stdio MCP server and an optional workflow skill for coding assistants. The server verifies existing signed evidence, returning a minimized summary; it does not read arbitrary files, issue receipts, grant approvals, monitor a coding assistant, or execute provider actions.

**Experimental preview, not production-ready or independently security audited.** The original booking evidence profile is `agent-receipt.demo.v1`, version `0.1.0`, designed for one simulated hotel booking, not a universal coding-tool execution profile. The tool refuses multiple booking actions, multiple acknowledgements, multiple search records, or unknown record/action types. An optional preceding hotel search is checked for its signature only; authorization and outcome checks apply to the single booking. Checks concern the evidence represented in the package, not all actions performed by a host. The separately scoped [coding preview](CODING_RECEIPT_PREVIEW.md) also supports the intentionally narrow signed one-action synthetic coding profile. Codex and Claude setup below uses standard MCP; these are checkout-based integrations; an installable local Codex package is available ([beta.5 quickstart](BETA5_QUICKSTART.md)), not a public marketplace publication. Actual native Codex scoped tool proof is documented in [beta.5 validation](BETA5_VALIDATION.md); native Claude execution is unverified.

## Prepare a demo (no real transactions)

Run from this checkout with Node.js 22–24:

```bash
npm ci
npm run mcp:demo
```

This produces `examples/mcp-sdk/package.json` and `examples/mcp-sdk/trusted-keys.json` from the simulated provider. Create a dedicated, operator-controlled evidence directory outside source control, copy the demo package there as `receipt.json`, and place the demo trust file in a separate operator-controlled location. Use one directory for evidence packages only, not a project root, user home or other broad directory.

For non-demo evidence, **never trust a package's embedded key hints**. Provision the trusted signer ID → base64url-encoded Ed25519 SPKI public key JSON map independently. Protect both the trust configuration and evidence directory (including parents) against modification by untrusted processes. Do not store private keys in the map. The map is loaded once per server process, so restart after operator-approved trust changes.

## Start the server

Pass absolute paths for an authorized local directory and the independent trust file:

```bash
npm run mcp:verify -- --evidence-dir "/absolute/evidence" --trusted-keys "/absolute/trusted-keys.json"
```

This process speaks line-delimited MCP JSON-RPC on stdin/stdout, not HTTP. There is no network listener. It waits for the host to initialize; use the SDK tests for a standalone protocol smoke test. An invalid startup configuration exits with a generic error, without printing paths or package data.

## Connect Codex

Replace all example paths with actual paths, including the entrypoint in the checkout:

```bash
codex mcp add agent-receipt -- node "/absolute/agent-receipt/packages/integrations/mcp/src/stdio-verifier.mjs" --evidence-dir "/absolute/evidence" --trusted-keys "/absolute/trusted-keys.json"
codex mcp list
```

Restart or reload Codex per your client. Remove the entry when no longer needed: `codex mcp remove agent-receipt`. This CLI command changes Codex's MCP configuration; run it only if you intend to install this server.

## Connect Claude Code

Run within the intended project:

```bash
claude mcp add --transport stdio --scope local agent-receipt -- node "/absolute/agent-receipt/packages/integrations/mcp/src/stdio-verifier.mjs" --evidence-dir "/absolute/evidence" --trusted-keys "/absolute/trusted-keys.json"
claude mcp list
```

Use the local scope to keep this configuration specific to your project and machine. Remove it with `claude mcp remove agent-receipt --scope local`.

The same commands are applicable in Windows PowerShell with quoted absolute Windows paths (e.g. `"C:\\work\\agent-receipt\\packages\\integrations\\mcp\\src\\stdio-verifier.mjs"`). If Node is not on the host's PATH, use its absolute executable path.

See official [Codex MCP documentation](https://developers.openai.com/codex/mcp) and [Claude Code MCP documentation](https://code.claude.com/docs/en/mcp).

## Optional workflow skill

Copy [the entire agent-receipt-verify skill folder](../skills/agent-receipt-verify/) to the project-local `.agents/skills/` (Codex) or `.claude/skills/` (Claude Code). Reload the client if needed. The skill instructs the assistant to use only the bounded MCP tool and interpret each disposition independently.

Ask: “Use Agent Receipt to retrospectively verify receipt.json and explain the authorization and outcome checks.” For the generated valid demo package, expect six verified dispositions. A tampered signature should instead yield `FAILED`; missing provider evidence can yield `INDETERMINATE`; unreadable files and unsupported profiles yield `NOT_CHECKED`. The output contains no paths, raw signed contents, signer names or finding messages; it contains bounded diagnostic codes/counts. Host logs and prompts may still retain the filename and summary.

## Verify the protocol locally

```bash
node --test tests/local-verifier.test.mjs tests/stdio-verifier.test.mjs
npm test
```

The stdio integration tests launch a separate server process using the official MCP SDK, enumerate the single read-only tool and invoke it, including adversarial cases. This demonstrates MCP protocol interoperability; it is not itself an end-to-end live model invocation in either Codex or Claude Code.

## Security boundary and limitations

- The caller supplies one flat, simple JSON filename, up to 128 characters; no arbitrary paths, key overrides, listing, writing, or network calls are provided.
- Evidence reads are bounded to 1,000,000 bytes. Trust configuration is separately bounded to 64 KB and 128 Ed25519 public keys. Regular-file, link and identity checks reduce accidental escape and race risks. This is not a hardened OS sandbox: portable path operations cannot fully defend against a malicious local process concurrently replacing parent directories; use dedicated operator-owned directories, restrictive privileges and appropriate isolation.
- The evidence package is plaintext on disk; the tool minimizes returned data, not storage risk. The operator is responsible for access controls, retention and deletion.
- A valid signature attests key possession and message integrity, not the truth of a signer's assertion. Missing events, compromised signers, stale revocation and actions bypassing instrumentation remain limitations.
- Generic coding-tool action schemas, real client event capture, durable key custody, stateful replay protection, independent security review and regulatory validation are later work.
