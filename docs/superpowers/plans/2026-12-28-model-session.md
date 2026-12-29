# Phase 6A implementation plan

1. Write red tests for single-action exact tool parsing, cross-session/unknown/replayed handles, stale and invalid actions, and empty-argument verify current. Implement an in-memory adapter preserving backend dispositions, with strict request schema and no retry. Run focused tests.
2. Write real SDK stdio integration tests using synthetic ordinary workspace and separate verifier; test operator review/approval/observation as separate calls, map no UUID to model, no mutation before approval. Add protected broker client mode with Linux-only integration coverage.
3. Add optional local Ollama runner using native tool calls, strict exactly-one call, fixed loopback /api/chat, explicit model allowlist, fixed synthetic input. No automatic apply or approval; deliberate terminal pauses. Red-test malformed native responses and endpoint policy. Document native versus adapted calls and exact test procedure.
4. Full regression, lint, typecheck, audit, package checks; document release gates, locally commit and archive.
