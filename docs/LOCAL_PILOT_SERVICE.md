# Single-tenant local pilot-candidate API (Phase 6D)

**Status:** disposable non-root Linux, loopback-only technical preview. Phase 6E adds explicitly provisioned HTTPS and stricter scoped access. It is not a production service, enterprise certification, independent human authentication, external IdP integration, or distributed transaction system. The service reuses the actual protected text broker; it does not offer scripts, path execution, general signing, public network access, user projects, or model prompts. No bundled default token/private key or reusable issuer.

## Architecture and roles
The service owns a dedicated protected run, external operator vault and sibling attribution directory under one trusted service OS user. It validates signed JWT access tokens via pinned direct JOSE 6.2.13 and local operator-selected public JWKS; no remote key discovery. ES256/P-256 only, exact access-token typ at+jwt and kid, issuer, audience, tenant, sub mapped to exactly one distinct role. Integer iat/nbf/exp, 300-second max lifetime, no clock tolerance. Exact configured client_id and scope per role, optional azp only if equal to configured client. A detected backward clock or wall/monotonic discrepancy latches auth denial until controlled restart; cross-restart trusted time is still an operations gate. Bearer only in Authorization header; no cookie/query credentials, Origin or CORS. All action operations POST with application/json, exact configured loopback Host, strict request schemas and bounded 20,000 bytes, header/concurrency/time limits. No token, text, key, detailed stack or raw evidence logs. Bounded exact old/new text disclosed only in principal preview, necessary for actual human review. Audit only minimized status/fixed disposition codes; no raw receipt, key, path or subject.

The role table:
| Route | Role | Request | Result |
|---|---|---|---|
| /v1/propose | agent | filename, operation create/replace, text | proposalId, awaiting review |
| /v1/prepare | observer | proposalId | independently observed signed pre-state and reviewDigest |
| /v1/preview | principal | proposalId | exact reviewed filename, operation, beforeText, afterText, reviewDigest, single-use 120s challenge |
| /v1/approve | principal | proposalId, reviewDigest, challenge | signed grant approvalDigest and expiresAt |
| /v1/apply | agent | proposalId | INDETERMINATE until independent observation |
| /v1/observe | observer | proposalId | deterministic disposition from separate actual post-state |
| /v1/revoke | principal | proposalId, approvalDigest | exact per-grant revocation only before slot consumption |
| /v1/audit | audit | proposalId | redacted receipt dispositions, identityAttribution, grantState, revocationAttribution, pilotOverall |
| /v1/availability | audit | empty object | redacted in-memory counters only |
| GET /healthz | none | no body or auth | alive and transport, not readiness |

The operator must personally authorize each exact preview and digest plus signed principal-specific 120s nonce, consumed by an exclusive durable approval-attempt slot; bearer access and nonce by themselves do not prove a person read it. Expired challenge requires fresh proposal. Durable attempt attribution precedes approve/apply/revoke/observe: malformed pre-existing final slot denies before side effect. A missing final after attempt, interruption or uncertain failure returns reconcile_required and INDETERMINATE, never a generic success/no-op; no repair. Actual process exit after applied target and receipt but before final attribution proved replay denied and audit indeterminate. Server creates signed durable exclusive attribution events for proposal/preparation/approval/apply/observation/revocation, bound to exact action/review/grant/execution/observation digest, config scope reference, stage, timestamp and pseudonymous subject ref. This is the service's attestation of verified token claims, not IdP-signed proof of intent or independent custody; subject hash can be reidentified by guessing. If grant creation succeeds but attribution event fails, service denies apply on restart; no recovery, inference or auto-retry. Missing observer attribution does not alter deterministic receipt cryptography but pilotOverall remains INDETERMINATE, not a fully attributed verified result. An audit report is not a signed portable identity record. All role keys and attribution key share the same service OS trust boundary; do not expose them to agent, browser, model or other users.

## Reproducible synthetic validation
```sh
npm ci --ignore-scripts
node --test tests/pilot-auth.test.mjs tests/pilot-service.test.mjs
```
Tests generate a fresh ES256 issuer in memory (no download, external service, usable reusable key or external token). Actual local HTTP and separate CLI service process exercise roles, synthetic text, explicit simulated operator review/approval and observation, invalid token/role/identity attribution/oversize/header/trust/approval denial, revocation, tampered/missing attribution, restart and concurrent apply. These are synthetic integration tests, not real human approval or production IdP validation.

## Explicit local operation
Use only a disposable dedicated Linux workspace in an operator-selected private parent directory outside the checkout; create three separate sibling directories via:
```sh
node cli/text-preview.mjs init-broker --run-dir "/absolute/synthetic/run" --targets README.md,notes.txt --operator-key-dir "/absolute/synthetic/vault"
node cli/pilot-service.mjs init-identity --dir "/absolute/synthetic/identity"
```
The operator must provide the exact public access-token verification configuration in a separate private JSON file (max 32KB), no embedded private JWK fields. Example shape only; replace placeholders with independently authorized public configuration, never use real enterprise secrets in this technical preview:
```json
{
 "root":"/absolute/synthetic/run",
 "operatorKeyDir":"/absolute/synthetic/vault",
 "identityDir":"/absolute/synthetic/identity",
 "issuer":"https://synthetic.invalid",
 "audience":"agent-receipt-local",
 "tenant":"synthetic-tenant",
 "subjects":{"principal":"operator-subject","observer":"observer-subject","agent":"agent-subject","audit":"audit-subject"},
 "clients":{"principal":"operator-client","observer":"observer-client","agent":"agent-client","audit":"audit-client"},
 "scopes":{"principal":"pilot:approve","observer":"pilot:observe","agent":"pilot:action","audit":"pilot:audit"},
 "jwks":{"keys":[{"kty":"EC","crv":"P-256","kid":"issuer-key-id","alg":"ES256","use":"sig","x":"<public base64url 32-byte coordinate>","y":"<public base64url 32-byte coordinate>"}]},
 "port":0,
 "transport":"http-dev"
}
```
Port 0 chooses an ephemeral loopback port. HTTP is explicit development only. Prefer replacing transport with https and adding absolute tlsCertPath and tlsKeyPath; provision host IP SAN 127.0.0.1 and private CA, service UID owner-only private-key permissions. Server uses TLS 1.3, rejects missing/invalid materials with no fallback. Client independently pins CA and validates IP SAN. Do not modify global CA trust. Start explicitly:
```sh
node cli/pilot-service.mjs serve --config "/absolute/synthetic/pilot-config.json"
```
The listener is always 127.0.0.1. Use authorized local test client with bearer token in memory only, exact Host, no Origin/cookies/query, application/json. Never put tokens on command line, logs, git or in shared documents. Stop process on interruption. Re-run the tests instead of fabricating credentials or default subjects. Do not mount run/vault/identity directories into the agent. Do not run external operator CLI against service-owned live state; test tooling is not a production service boundary.

## Operations and external release gates
1. Provision actual dedicated OS/service identities, restrict agent and whole native model host filesystem/network, independently test isolation. Implement authenticated operator interaction and delegated observer identity, enforce MFA/step-up and genuine human exact review. Current tests validate scoped roles, not real IdP account lifecycles.
2. Actual local TLS1.3 tested; require production TLS/mTLS termination, protected bearer storage, threat-tested reverse-proxy and authentication/session controls before any non-loopback deployment. No real public network exposure in preview. Need policy for token revocation, key rotation, disabled accounts, JWKS freshness, clock security, certificate lifecycle, and role changes. Current service latches observed trust/config drift; immutable startup subject/JWKS config, no uncoordinated rotation. Pinning does not guarantee race-free trust change during atomic publication; stop/quiesce/reconcile before reprovision/restart.
3. Independent HSM/KMS key custody, permission checks/backups, append-only off-host ledger, key lifecycle, tamper-resistant retention, audit trail access/retention/privacy review. Local same-UID host can read or corrupt all state, roll back files, or bypass CLI; service trust boundary must be isolated. Scope reference changes fail closed for existing events, not auto-migrated.
4. Crash/power-loss and filesystem validation; atomic target and separate signed receipt/identity events are not one distributed transaction. Quarantine uncertain state, preserve private evidence, never clear reservation/lock/replay, no manual fabrication. No real model-host confinement, generalized external action profiles or cross-tenant authorization.
5. External security/architecture review and independent adversarial test, actual consenting pilot users, incident handling, service observability/error budget, backup/restore and rollback runbook, privacy/legal review, actual separate model families/native hosts. Publication requires separate explicit approval.

## Phase 6E constrained actor and availability
Actual rootless Linux SDK actor in disposable namespace has readonly packages/dependencies, no host run/vault/identity/TLS mount, no capabilities, no host env sentinel, isolated network namespace. A fixed trusted test-only crossed MCP bridge exposes just propose/apply, binds to fixed local TLS client with synthetic agent-role token and pinned CA held in parent (not given to actor). It cannot contact service directly or access target/ledger, role, attribution or TLS keys. Actual independent principal/observer test requests separately verify exact action; replay denied. This is a fixed SDK test actor proof only, not a fully confined native Codex/Claude or real service process boundary. See [deployment reference](LOCAL_DEPLOYMENT_REFERENCE.md).

Fixed-window quotas (default global 120 / subject 60 per 60 seconds, monotonic clock), up to 16 connections and eight active requests, absolute initial 3s header/handshake and separate 3s post-TLS header deadline, 10s request deadline, no keepalive continuation; fixed request-size/header limits. Verified 16 incomplete TLS header connections time out in ~3s, subsequent auth request works. A hostile same-host process can still refill connections or consume global quota: no DoS guarantee, actual OS socket isolation/authenticated upstream admission and resource policies required. /healthz is redacted liveness only; audit availability counters are in-memory and reset upon restart, not an SLA or authenticated readiness metric. Graceful close stops admission, drains and bounds socket close; timeout does not imply cancellation or no mutation, reconcile after uncertainty.

## Phase 6F signed audit snapshots
Optional explicit separate audit signing key and independently obtained anchor provision via init-audit config, audit-only POST /v1/audit-snapshot, deterministic CLI and offline browser authentication. See [signed snapshot guide](SIGNED_PILOT_AUDIT_SNAPSHOT.md). Signs bounded historical service claims only, no raw evidence, generic signing or embedded trust. Unsigned report remains unauthenticated.

## Phase 6H actual local Keycloak integration
Explicit optional providerProfile keycloak-at+jwt-v1 supports the observed official Keycloak access token shape with omitted optional nbf (validated iat effective start) and requires signed Bearer payload+jti. Default strict-v1 retains required nbf and no ID token authorization. See [actual Keycloak proof and recipe](KEYCLOAK_INTEGRATION_PROOF.md). Actual revoked/disabled already-issued token remained offline-valid until expiry; enterprise must implement independently verified live revocation/introspection at trusted ingress. No production human MFA/SSO claim.

## Phase 6I live introspection
Explicit optional pinned local Keycloak introspection per [online mode guide](KEYCLOAK_LIVE_INTROSPECTION.md), local JWT validation first, actual RFC7662 active+matching claims check every authorized request and again immediately before consequential action. Inactive/expired/mismatch denied; unavailable/malformed/timeout fails closed, no cache or offline fallback. Actual revoked/disabled agent no target write and actual IdP outage 503 no write, real synthetic PKCE principal exact approval and signed snapshot verified. Default offline remains limited. Global authenticated regular vs reserved audit/principal and anonymous quotas separated, no hostile-host DoS claim.

## Phase 6J principal assurance
Optional `principalAssurance: {"requiredAcr":"2","maxAuthAgeSeconds":15}` requires explicit online Keycloak mode. The service denies principal requests unless the signed access token's exact ACR and integer, non-future fresh auth_time also match live introspection. Other roles are unchanged; configure the policy to match independently verified IdP authentication flows. ACR is a provider assertion, not proof of human comprehension or phishing resistance. No automatic reauthentication or approval; re-login and review a fresh proposal if expired. See [step-up design](superpowers/specs/2026-12-28-step-up-design.md). The optional real synthetic Keycloak proof is `KEYCLOAK_HOME=/absolute/verified/keycloak node --test tests/keycloak-mfa.proof.mjs`.

Optional independent software custody for the audit snapshot key: [external OpenBao Transit proof](EXTERNAL_AUDIT_SIGNING.md) (Phase 6J, disposable test only).

## Post-beta.4 standalone native agent bridge
See [pilot agent client design](superpowers/specs/2026-12-28-pilot-agent-bridge-design.md). Non-root Linux MCP stdio client configured with only explicit loopback service authority, public CA and public auth policy, and a private agent-role access token file. No service state, protected signing credentials or operator authority. Only propose/apply; no raw request, approval, observer/audit or implicit retry. Configure an independent private file with exact fields `url`, `caPath`, `tokenPath`, `identity` (same pinned public issuer/audience/tenant/subjects/clients/scopes/JWKS and optional providerProfile; not the server config). Token file and containing directory service-user owned and private, fresh short-lived bearer; only the path, not bearer, goes in host command. Use scoped per-process MCP config:

```sh
node /absolute/release/packages/integrations/pilot/src/stdio-agent-bridge.mjs --config /absolute/private/agent-client.json
```

Direct native host running as same OS user is NOT whole-host isolation. Do not mount service data, keys, credential directories or unrestricted network into model process. Actual rootless SDK actor test uses production bridge outside actor and crossed stdio with actor unable to read even agent bearer; only two exposed operations. Production whole native Codex/Claude host isolation, remote/mTLS ingress, real operator accounts and credentials are separate external gates. Transport/response uncertainty is INDETERMINATE and must be reconciled, never retry/regenerate approval automatically. Live mode requires HTTPS and same exact principal token across review/approval; refresh requires fresh review; offline test mode has weaker subject-bound challenge.
