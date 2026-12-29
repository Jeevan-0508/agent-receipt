---
name: agent-receipt-verify
description: Verify an existing local signed Agent Receipt evidence package using the configured read-only MCP verification tool. Use when asked to check a receipt's integrity, signatures, authorization, outcome or completeness; not for intercepting or approving new actions.
---

1. Confirm the operator has already configured the Agent Receipt local verifier MCP server and has provided the exact evidence filename. If not, ask for a filename or explain that the local MCP server must be configured by the operator.
2. Call the server's `verify_receipt` tool with that filename only. Do not send raw evidence, private keys or caller-supplied trusted-key overrides to the model or tool. Do not substitute a shell/file read if the server refuses access.
3. Report the returned overall, integrity, signatures, authorization, outcome and completeness dispositions separately. Include diagnostic code names/counts if useful. Never infer an outcome that was not verified.
4. Distinguish `NOT_CHECKED` (verification not performed), `FAILED` (checks failed), `INDETERMINATE` (evidence insufficient) and `VERIFIED` (checks satisfied under the configured trust/profile). Recommend obtaining missing independently trusted evidence for an indeterminate outcome, not altering a signed record.
5. Explain the boundary if asked: this is retrospective verification of an existing package under the single-booking demo profile (authorization and outcome are for that booking), not a proof of all automated activity, a real-world truth guarantee, a compliance certification, or authorization to perform a new action. Do not disclose local paths, raw signed payloads, signer identifiers or secret material.
