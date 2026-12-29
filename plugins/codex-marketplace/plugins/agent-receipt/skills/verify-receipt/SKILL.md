---
name: agent-receipt-verify
description: Check a user-selected signed Agent Receipt evidence package using the local explicitly configured receipt verifier. Use when asked to verify a receipt, integrity, authorization, signatures or outcome.
---

Use the configured `verify_receipt` tool with one user-specified filename within its operator-selected evidence directory. Never ask for arbitrary key paths or trust embedded key hints. If the tool is absent, configuration unavailable, or returns NOT_CHECKED, explain the problem and ask the user to configure the local plugin, not to broaden filesystem access. Report each returned disposition accurately; signatures alone are not proof of factual truth. INDETERMINATE is not VERIFIED. Do not edit evidence, execute actions, upload private receipt contents, or infer universal compliance.
