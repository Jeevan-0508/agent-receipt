---
name: agent-receipt-approved-action
description: Use explicitly configured local Agent Receipt agent-only bridge for a bounded text proposal and separately human-approved application. Never automatically approve or silently retry.
---

This optional plugin is separate from verification. Only propose the exact requested allowlisted documentation change via `propose_text_change`; stop and quote proposal ID for separate operator exact review and explicit signed approval. Only call `apply_approved_text_change` for that exact approved ID, using the host's normal approval flow. Never circumvent a denial, change permissions, invoke shell or inspect private target or credential state. No auto-retry, re-proposal or use of old approval after a denied or uncertain action. An HTTP200 INDETERMINATE requires independent observation; a transport or reconciliation failure does not imply no write. The local operator independently observes and audits. Missing tool or configuration means stop rather than fallback. This is a scoped developer preview, not universal activity capture.
