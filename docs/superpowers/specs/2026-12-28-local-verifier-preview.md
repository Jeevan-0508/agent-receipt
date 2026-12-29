# Agent Receipt Phase 1 — local verification plugin preview

## Goal
A coding assistant can request retrospective verification of an already-existing signed Agent Receipt package without reading the raw evidence into its conversation or receiving private keys. Reuse the current core verifier and official MCP SDK; expose a read-only stdio tool. This is not a universal activity monitor, action authorization gateway, standards conformance assertion, or compliance certification.

## Approaches
- Hook all agent actions immediately — rejected for Phase 1: host-specific semantics, gaps between events and actual outcomes, security boundaries and replay protection remain unverified.
- Ask agent to upload raw evidence as MCP arguments — rejected: unnecessarily moves exact action details to the client/model.
- Operator configures a dedicated local evidence folder and trusted public-key file; server reads only a flat evidence filename and returns minimal disposition. Chosen because it is inspectable, vendor-neutral, supports testable integrity checks, and can be adapted to Codex and Claude local MCP configuration.

## Requirements
1. Explicit startup parameters: evidence directory and trusted-keys JSON file. Resolve real location and load trusted key configuration at startup; never accept caller-supplied key hints or private keys. No network service, no write tools, no automatic agent action interception.
2. Only regular, bounded JSON files in that folder; reject absolute/relative traversal, symlinks, non-json, nested paths and oversized packages. Do not report absolute paths or raw package content, record IDs, signer names or finding messages to MCP clients.
3. Return separate overall, integrity, signatures, authorization, outcome and completeness dispositions plus bounded finding code counts. Distinguish invalid package or unreadable file from a verified outcome. Do not say that an evidence package proves every action.
4. Exercise against real stdio MCP transport with allowed, tampered, indeterminate, untrusted, missing and out-of-scope package cases. Test forged embedded trust, traversal, symlink, oversized and output leakage, then rerun existing suite.
5. Document exact local installation from a checkout for Codex and Claude Code using explicit evidence directory and independently provisioned trust; verify real protocol using SDK, report if actual clients are unavailable. Do not publish, install remotely, or modify user settings.

## Beyond this phase
Phase 2: generic tool-action schemas, host-specific adapters and honest observed/outcome semantics, protected keys, durable replay controls and redacted private evidence. Phase 3: pilots, telemetry interoperability, security review, deployment/retention operations. Phase 4: external validation and production release gate.
