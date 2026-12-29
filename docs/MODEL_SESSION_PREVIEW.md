# Optional model session reliability preview (Phase 6A)

This is a small trusted adapter over actual SDK stdio MCP. No core signature logic changed. A single in-memory session permits precisely one selected filename and operation, an optional exact synthetic text, one successful proposal, one opaque random 12-hex handle, one apply attempt, and repeatable read-only verify-current. A handle is not an approval or bearer authorization; the backend still requires the separate signed exact review, fresh time-bounded one-use grant, and independent observation. The adapter closes after a failed apply; no silent repair, fuzzy matching, automatic retries, approval tools or alternate target. Session restart discards handle mapping; new proposal and approval required. The model sees only the handle and minimized statuses, never the underlying UUID, paths, receipt bodies or signing keys. The ordinary same-OS-user path is not a security sandbox.

## Reproducible protocol tests
```sh
npm ci --ignore-scripts
node --test tests/model-session.test.mjs
```
This runs mock/native-schema checks and actual stdio MCP calls against dedicated generated synthetic fixtures, including ordinary writer and verifier and Linux protected broker. No models or network used. Protected mode is skipped on non-Linux; it proves only the actual broker backend protocol, not confinement of a real model host.

## Independent live local model test (optional)
Prerequisites: explicitly installed/running Ollama at 127.0.0.1:11434 and one allowlisted installed model: qwen2.5:0.5b, qwen2.5:1.5b, llama3.2:3b, mistral:7b. This program never downloads models or connects to an external service. No shell command from a model is executed. Do not start it unless willing to send the fixed synthetic text to the local model server. The server and local OS are trusted; this does not verify its own network/configuration. Use an interactive terminal:
```sh
node cli/model-preview.mjs --ollama qwen2.5:0.5b --synthetic-only
```
On Linux, optionally append `--protected-broker` to use the protected broker backend; the harness itself is not confined. The ordinary mode supports Windows. A new temp directory (outside checkout) contains only generated fixtures, keys and state. No user-selected project paths allowed. The model must request the native tool exactly once with valid structured arguments: replace README.md from Before newline to After newline. Adapter verifies target/operation/exact text. Model may fail; no fallback or repair. The terminal prints independent operator commands, to be run in another terminal from checkout:

1. Run displayed `review`, inspect exact old/new text and digest. Approve only that action using printed `approve` with that digest. This is a separate manual human authorization. Do not paste commands or digest into model.
2. Type APPLY into runner only after successful approval. Native model must request exact short handle. Adapter maps handle to known underlying UUID and requests actual MCP apply. Verify actual target bytes separately. Successful applied receipt remains INDETERMINATE.
3. Native model must request verify_current with empty object. Then independently run printed observe-after command, check actual bytes, type VERIFY.
4. Native model calls verify_current again; deterministic verifier should return VERIFIED. Any failed/ambiguous call terminates without a retry. Preserve sanitized outcome only, never archive generated private keys or raw local state. Delete generated synthetic directory manually when no longer needed.

The tool requests are **native model output** (Ollama API); the subsequent UUID arguments are **trusted adapter-generated MCP calls**, not model-native UUID calls. This distinguishes reliability from the earlier direct Qwen calls. Do not claim universal model ability or native host integration.

## Independent Claude test
Claude Code CLI availability/authentication is not assumed. Follow the existing [local verifier](LOCAL_VERIFIER_PREVIEW.md) and [text-workspace guide](TEXT_WORKSPACE_PREVIEW.md) using disposable synthetic fixtures and project-local explicit MCP config, no private workspace. Record actual client/version, model family, native tool requests, tool argument validation, denial/no mutation before approval, explicit independent operator review/apply/observe and verified result. An actual Claude-native tool invocation is an independent gate and not an outcome of the adapted Ollama runner. No remote model credentials, service sign-ups, or installation performed by this preview.

## Release status
See [release candidate gates](RELEASE_CANDIDATE_CHECKLIST.md). Current tests are development evidence, not independent enterprise certification.
