# Agent Receipt local verifier Implementation Plan

**Goal:** Add the read-only local stdio verifier preview.
**Architecture:** a narrowly scoped reader and summary adapter invoke the core verifier with operator-controlled trust; MCP client only passes a flat package filename. CLI configuration and local skill are integration surfaces.
**Tech stack:** Node.js, official MCP SDK, Zod, existing core verifier.
**Spec:** docs/superpowers/specs/2026-12-28-local-verifier-preview.md

- [x] Add failing direct tests for `createLocalVerifier({evidenceDir,trustedKeysPath})` and `verifyFile(filename)`: valid, tampered, indeterminate, untrusted and malformed outcomes, path, symlink, size, no raw evidence. Implement fixed-root bounded file reader and minimized output.
- [x] Add failing real stdio SDK transport test for listing/calling read-only `verify_receipt` tool and invalid configuration. Implement stdio entrypoint and add package script.
- [x] Add integration documentation and installable workflow skill, with exact Codex/Claude MCP configuration; run direct CLI and SDK tests and baseline suite, lint, typecheck, package verification. Preserve limitations and no publication.


## Local validation evidence

- Direct verifier tests passed (11). Stdio client tests passed (3); both suites were observed failing before the underlying implementation existed. A follow-up test for ambiguous multi-booking/multi-acknowledgement packages also failed before the scope guard was added, then passed.
- `npm test`: 87 passed, 0 failed on Node 24.24.0 (73 existing, 14 new).
- `npm run lint`: passed, 26 JavaScript files. `npm run typecheck`, `npm run secret-scan`, and `npm run build`: passed.
- `npm run test:packages`: independent core/SDK tarball install, receipt generation and CLI verification passed. Initial offline attempt lacked cached npm metadata; retry with the package cache and ordinary registry access passed.
- `npm run mcp:demo` then `npm run verify -- examples/mcp-sdk/package.json --trusted-keys examples/mcp-sdk/trusted-keys.json`: all six dispositions VERIFIED.
- Official SDK stdio round trip starts a separate Node process and initializes, lists and calls the verification tool. Codex CLI add/list/remove commands also passed with an isolated temporary CODEX_HOME; no user configuration changed.
- Claude Code CLI not installed on this validation machine. No end-to-end live model invocation in Codex or Claude Code, Windows validation, independent audit, or publication claimed.


## Cross-platform and dependency follow-up

Windows reported 86/87 passing initially; its user process lacked permission to create a file symlink. Traversal/missing-file tests now run independently and additionally cover Windows drive paths, alternate data streams and device names. A separate symlink regression uses a genuinely valid outside-root signed receipt and asserts that it is not read. On Windows only, inability to create the symlink (EPERM/EACCES) results in an explicit skip; unexpected errors still fail. Linux ran this test successfully; the updated Windows suite and privileged Windows symlink test remain separate validation gates.

The online npm audit initially reported four vulnerable packages (two critical and two moderate). Pinning the minimum patched versions in the existing major ranges updates @hono/node-server 2.1.5 → 2.1.6, Hono 4.13.14 → 4.13.26, cross-spawn 7.0.6 → 7.1.1 and Vite 8.3.5 → 8.3.7. The three transitive dependencies use root overrides compatible with MCP SDK 1.32.2. Vite's normal transitive lockfile changes were retained. No force upgrade and no advisory suppression were used. Online npm audit returned zero findings after remediation; this is a dependency snapshot, not an independent security audit.

Post-remediation verification (Linux/Node 24.24.0): 88/88 Node tests passed with zero skips, including actual SDK stdio and the symlink test; lint, typecheck, secret scan, web build with Vite 8.3.7, independently installed packaged SDK verification, and official MCP demo CLI verification all passed. Live model-host invocation and updated Windows validation remain outside this Linux result.
