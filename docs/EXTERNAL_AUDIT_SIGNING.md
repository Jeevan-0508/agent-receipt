# External audit signing custody (Phase 6J)

**Actual OpenBao Transit proof in disposable TLS development mode, not hardware-backed security, production HSM/KMS, independent OS custody, or enterprise certification.** Only the dedicated redacted audit snapshot key moves to the external provider. Principal, observer, agent, and attribution keys retain the existing preview custody path. The signing provider credential is scoped to one named audit key, not exposed to HTTP callers or models. A leaked credential can still sign arbitrary bytes with that named key; Transit is not a human-intent verifier.

## Provider provenance and actual test

Official OpenBao release [v2.7.4](https://github.com/openbao/openbao/releases/tag/v2.7.4), Linux amd64 archive `openbao_2.7.4_linux_amd64.tar.gz` from the official release. Publisher SHA256: `07da74902ea02b35acf06dd5e446e02fd8dd982f82ca06a0ae6c4e27a38d0cd4`. Verified the downloaded archive against the official GitHub asset digest **and** the GPG-signed published `checksums.txt`. The GPG verification matched primary fingerprint `66D15FDD87287219C8E15478D200CD702853E6D0` and signing subkey `E617DCD4065C2AFC0B2CF7A7BA8BC08C0F691F94` published in the [OpenBao installation guide](https://openbao.org/docs/install/), with a good signature (local keyring had no web-of-trust certification; explicit publisher fingerprint comparison). No global installation or trust-store change. `bao version` reported v2.7.4, commit `d4c90227aed1b223f313500d5aaccef7c39fdc3f`.

Reproduce using an independently checksum/signature-verified binary extracted outside the checkout. The opt-in proof checks binary version; it does not download the binary or authenticate an arbitrary operator-supplied path. Never point this test at a real key service or use real credentials.

```sh
npm ci --ignore-scripts
npm run build
OPENBAO_BIN=/absolute/verified/bao node --test tests/openbao-transit.proof.mjs
# Optional actual browser import of the signed snapshot into the offline dashboard:
OPENBAO_BIN=/absolute/verified/bao PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/absolute/approved/chromium node --test tests/openbao-transit.proof.mjs
node --test tests/external-audit-signer.test.mjs tests/signed-snapshot.test.mjs tests/pilot-auth.test.mjs tests/pilot-tls.test.mjs
```

Proof spawns the official `bao server -dev-tls -dev-no-store-token` on ephemeral loopback port under a private temporary HOME, captures/discards dev stdout/stderr (contains synthetic root credential), generates two non-exportable Ed25519 keys with plaintext backup disabled, and issues a short-lived sign-only no-default-policy credential. The fixture obtains the public key in a separate admin context and provisions the audit anchor independently of the application token. It uses real HTTPS pilot routes and actual signed receipt/role attribution workflow, exports a snapshot with sixteen duplicate rows containing >4 KiB canonical bytes, and verifies with unchanged offline CLI. With actual sandboxed Chromium, imported the signed snapshot and separate public anchor through dashboard file inputs and observed sixteen authenticated historical rows. All proof workspaces and provider state are temporary; no credentials or private keys saved in repository.

Actual denials: scoped token cannot read key metadata, export signing key, backup, rotate, or sign a different named key (HTTP 403); root-level private export denied for non-exportable key. Incorrect token/CA, nonexistent version, rotated key mismatching old pinned public anchor, disabled v1 signing, revoked token and stopped provider cannot produce a signed snapshot. After independently provisioning v2's public anchor and a new scoped token, v2 signs and verifies; saved v1 snapshot remains verifiable with its original historical anchor. Unit TLS tests separately exercise wrong key/response version/redirect, insecure token mode, malformed external config, non-snapshot input before dispatch, and anchor drift during remote signing (latched). This is a separate-process software key custody demonstration under the same test host identity, not proof against malicious host/admin, memory compromise or provider bypass.

## Optional configuration

The existing `init-audit` command and PEM local preview work unchanged when `auditTransit` is absent. External mode instead requires the operator to provision a public anchor outside the identity/run/vault directories; do **not** call `init-audit` in external mode, and do not leave a local audit private PEM. The external mode rejects an existing PEM and never falls back to one. Use the existing pilot config with `auditAnchorPath` plus:

```json
{
  "auditTransit": {
    "mode": "openbao-transit-v1",
    "url": "https://127.0.0.1:8200",
    "caPath": "/absolute/private/provider-tls/ca.pem",
    "tokenPath": "/absolute/private/sibling-credential-directory/token",
    "keyVersion": 1
  }
}
```

`url` permits exact loopback HTTPS authority and explicit port only; no path, query, redirects, public listener, or TLS bypass. The fixed path is `/v1/transit/sign/agent-receipt-audit-snapshot`. CA is operator-pinned via explicit file; Node validates server chain and IP SAN using TLS 1.3. Token file must be regular singly linked, owned by service OS user, mode private, and in a distinct private sibling directory (not run, vault, identity, or anchor); file is loaded into process memory, never returned or printed. No environment token fallback. The adapter limits time and response size, validates the exact expected provider signature version and canonical 64-byte Ed25519 signature, computes digest locally and verifies using the independently pinned public key before returning. It checks the anchor again after signing; a detected mismatch latches denial. Existing snapshot envelope and browser/CLI verification do not change. No prehash, Ed25519ph, or message-digest substitution.

Create keys inside a separately managed provider with type `ed25519`, `derived=false`, `exportable=false`, `allow_plaintext_backup=false`, fixed key version and no auto-rotation for the proof. Supply only an exact named-key sign path policy, not `root` or full Transit capability:

```hcl
path "transit/sign/agent-receipt-audit-snapshot" {
  capabilities = ["update"]
}
```

Ensure the operator independently verifies public key metadata and version, converts the exact raw 32-byte Ed25519 public key (OKP Ed25519) to base64url SPKI DER as used by the existing anchor, and binds it to the correct issuer/tenant/run references. Preserve the historical anchor separately. Stop/quiesce before rotating and explicitly reprovision new key version and independently obtained anchor; no automatic key refresh. Failure returns `operation_denied`, never a substitute locally signed snapshot. Underlying receipt and prior historical snapshots remain unaffected.

## External release boundary

Development server is in-memory/unsealed and uses temporary root credentials; not appropriate for deployment. Actual production would need independent service OS identities and independently administered OpenBao or external KMS/HSM, sealed persistent state, HA/backups, TLS/mTLS, workload authentication and credential renewal/revocation, independently controlled audit anchor issuance/rotation, logging/retention with pseudonymous evidence protection, real provider failure metrics/operational review, and external security testing with consenting pilot users. OpenBao [Transit API](https://openbao.org/docs/api/secret/transit/) permits raw Ed25519 message signing; [server dev TLS](https://openbao.org/docs/commands/server/) is explicitly non-production; [ACL policy](https://openbao.org/docs/concepts/policies/) constrains endpoint/key, not signed-message semantics. The existing fresh-run recovery helper deliberately rejects external custody before writing any state; independent operator provisioning of a fresh provider key and new run-scoped public anchor is required. Do not expose credentials to any AI model or add generic signing routes. No paid cloud account or actual external party contacted. This milestone does not migrate principal/observer/agent/attribution keys, protect against a hostile host, or establish HSM-backed signing.

## Phase 6K optional all-role external custody

A separate explicit fresh protected broker mode replaces **all five application signing PEMs**, not the TLS server key or OIDC provider key. Requires `roleTransit` exactly `{agent, attribution, observer, principal}` plus `auditTransit`; each value has the same schema above, same pinned HTTPS provider/CA, separately provisioned distinct private token file and exact fixed key version. The fixed names are `agent-receipt-agent`, `agent-receipt-attribution`, `agent-receipt-observer`, `agent-receipt-principal`, `agent-receipt-audit-snapshot`. Each credential has only `update` on its exact Transit sign path, no metadata/export/admin/backup/other role. Configure non-exportable Ed25519 keys at provider. No sharing tokens. Service checks distinct paths and credential contents; a trusted separate provider administrator must verify actual policies and key properties (a distinct token string alone does not prove a distinct policy). Only trusted service has credentials; a compromised service or provider administrator is outside this proof. No provider-side human approval or hardware HSM claim.

Use a new private sibling parent directory and independently acquire five public SPKI DER base64url keys from provider admin context. Prepare one public-only provision JSON containing exact `targets` (bounded .md/.txt filenames) and `publicKeys` (agent, attribution, audit, observer, principal). Private config specifies HTTPS, paths, exact pinned auth/IdP and the five Transit credential-file configurations. `roleTransit` must be present in addition to `auditTransit`. Then:

```sh
node cli/pilot-service.mjs check-config --config /absolute/private/config.json
node cli/pilot-external-init.mjs --config /absolute/private/config.json --public-provision /absolute/public-provision.json
node cli/pilot-service.mjs serve --config /absolute/private/config.json
```

Fresh provision creates exact `external-roles-v1` run metadata, three trusted role public keys, attribution public key, and run-bound audit anchor. All five public keys must be distinct valid Ed25519; all four state/anchor directories must not exist and must be sibling directories. Never reuse active-run grants, ledger or permissions. No PEM creation, no default credentials, no overwrite or local fallback. On partial provisioning quarantine fresh paths. Repeating initializer rejects. `check-config` is shape only; it does not prove the actual provider grants. Normal local writer/legacy recovery cannot act on this external mode. Separately approved fresh historical recovery is required. Service only allows existing role-specific workflow signing operations; not a public arbitrary sign endpoint. Local service and CLI still verify every returned signature against pinned public anchors.

Actual two-test OpenBao proof on official verified 2.7.4: five actual unique non-exportable keys and five distinct sign-only credentials, all 20 cross-role signing requests denied plus five export denials; real CLI public-only provisioning and duplicate init rejection, duplicate credential and local PEM injection rejection, HTTPS-only start. Real TLS exact scoped action and separately observed outcome plus redacted audit signature VERIFIED, actual principal-signed pre-consumption revocation refused application, all five local signing PEMs absent. After separately approved second action, agent signing credential revoked: atomic target written exactly but execution signature unavailable, service returns reconcile_required and retained replay lock prevents reexecution; audit never promotes it to VERIFIED. This is intentionally uncertainty, not success or a statement that no write happened. Actual provider has same host OS identity and disposable TLS dev mode; production custody and availability, dedicated service/IdP/provider deployment, independent role administration, HSM or independent service protection remain external gates. No fallback or automatic repair after an uncertain action.

### Readiness and interrupted proposal handling (post beta.4 hardening)
All external keys configured for a run must successfully sign their own bounded, random domain-separated `agent-receipt.transit-readiness.v1` challenge and verify against the pinned public anchors at startup, before a listener is opened. All-key preflight also precedes stateful routes. This is a point-in-time proof that these credential/key pairs can sign the fixed challenge, not proof of provider policy or later availability. Audit-role-only `POST /v1/readiness {}` reports READY or NOT_READY and bounded orphan count; `/healthz` is unauthenticated liveness only. No signed challenge, token, key, detailed provider error, or arbitrary signing API is exposed. Read-only historical audit remains available as permitted by auth (signed snapshot generation independently needs its key). If provider credentials are revoked before apply, preflight denies before mutation; a failure after successful preflight/atomic publication can still leave uncertainty, and replay stays denied.

Proposal attribution is signed before proposal persistence. If later persistence/attribution commit is interrupted, the run's bounded proposal inventory may contain inert orphan(s): no bound proposal event means prepare/apply denied. Readiness reports NOT_READY and all stateful routes are blocked until operator quiesces, preserves the private run for investigation and provisions a fresh run; never fabricate/sign a missing historical event, clear consumed markers or silently recover. A restart cannot treat an orphan as ready. Point-in-time readiness is not a transactional external-provider guarantee, production SLA, or immutable storage rollback protection. Actual synthetic HTTPS signing-fixture regressions reproduce startup admission and orphan persistence, then verify all five fixed key challenges, readiness role denial, blocked provider outage, interruption and post-write execution-sign denial. Earlier genuine OpenBao beta.4 proof remains historical; optional actual proof now expects preflight denial before write and requires independent rerun.
