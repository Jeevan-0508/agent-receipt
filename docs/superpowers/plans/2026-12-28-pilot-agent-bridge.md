# Pilot agent bridge implementation plan
> **For agentic workers:** use executing-plans with test-driven-development.
**Goal:** Real standalone native-host MCP client for two agent-only pilot operations.
**Architecture:** Pinned TLS client and exact auth policy isolated from protected service, reusable stdio SDK server. Tests through actual MCP processes and a rootless actor boundary.
**Tech Stack:** Node HTTPS, JOSE existing auth, MCP SDK, Zod.
**Spec:** docs/superpowers/specs/2026-12-28-pilot-agent-bridge-design.md

- RED actual standalone stdio and TLS denial tests; private mode, invalid credential roles; fixed argument validation, exact response projection. Implement createPilotAgentClient and createPilotAgentBridge.
- Real wrong CA, redirects, malformed response, time/uncertain result tests, and replace test-only crossed bridge in rootless actor with actual production bridge. Confirm no secrets/state in child or results.
- Actual native host feasibility with disposable configuration, no private account reads or relaxed security. Document distinct host boundary limitations, actual acceptance and gates; global regression and independent review before final package.
