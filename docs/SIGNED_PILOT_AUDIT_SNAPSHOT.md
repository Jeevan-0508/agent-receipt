# Signed, redacted pilot audit snapshots (Phase 6F)

An authenticated audit-reader role can request a bounded historical snapshot of up to 32 selected, known proposal IDs. The service signs a canonical RFC 8785 JSON payload using a separately provisioned Ed25519 **audit snapshot** role. It is not a generic signing oracle; there is no caller-defined payload or embedded public trust. The distinct private key is held in the service identity directory, not in agent mounts or returned by API. At startup the service checks the audit key matches the independently pinned public anchor and is distinct from principal, observer, agent and attribution role keys. Live observed anchor change latches signing denial. This remains a trusted same-UID local service, not hardware-protected independent auditor custody.

## Provision separately
Use a dedicated private sibling directory (outside run, vault, identity and checkout) for the public trust anchor. Add absolute auditAnchorPath to the explicit local pilot config; example: "/absolute/synthetic/audit-anchor/public.json". Parent directory must already exist and be distinct. From checkout:
```sh
node cli/pilot-service.mjs init-audit --config "/absolute/synthetic/pilot-config.json"
node cli/pilot-service.mjs serve --config "/absolute/synthetic/pilot-config.json"
```
This creates an exclusive dedicated private signing key and separate public anchor; never overwrites existing provisioning. Incomplete provisioning must be quarantined, not overwritten. The public anchor contains only profile/version, signer ID, public Ed25519 SPKI key and hashed issuer, tenant and run scope. Obtain the anchor from an independently trusted operator via separate authenticated channel, not from snapshot sender or embedded trust. Keep an authorized public-anchor copy separate from the service. In production, independently managed KMS/HSM, auditor-controlled key registry and rotation/revocation are still gates; current service and operator share OS identity. No credentials, generated keys or fixture state belong in source archives.

## Authenticated request
POST /v1/audit-snapshot (audit-only access token, existing pinned client/scope), application/json:
```json
{"proposalIds":["<existing-proposal-uuid>"]}
```
No arbitrary path, key, time, statuses or raw content accepted. Duplicate IDs within the selected inputs are labeled; differing observed variants for the same hashed proposal flag conflict, never pilot VERIFIED. This is not a complete inventory or global duplicate/conflict detection. The signed envelope binds profile/version, unique snapshot id, generation time, issuer/tenant/run references, and redacted rows: proposal/action/receipt hashes, deterministic receipt statuses, separately checked ledger marker and identity attribution/revocation status. Exact receipt fingerprint from broker verification is compared against binding reads and another broker verification; instability/unsupported evidence becomes NOT_CHECKED. These are service observations with bounded checks, not an atomic historical snapshot of all protected state or externally authenticated proof of causality. Grant state REVOKED means valid exact revocation independently checked by service; separate ledger VERIFIED indicates the consumed marker was verified against receipt. Do not equate signed summary authenticity with a valid underlying receipt. A missing attribution can coexist with receipt VERIFIED, while pilotOverall is INDETERMINATE.

## Independent deterministic verification
Save signed redacted envelope and separately obtained public anchor as local files. The verifier strictly validates exact schema (unknown fields rejected), size, fixed profile/version, issuer/tenant/run scope, canonical status/duplicate/conflict consistency, Ed25519 signature and SHA-256 digest; no raw receipt, private key or network required:
```sh
node cli/verify-audit-snapshot.mjs --snapshot "/absolute/snapshot.json" --trusted-anchor "/independent/trust/public.json"
```
Success emits authenticated: true and redacted payload, meaning historical_service_snapshot_only. Failure exits 2 with generic diagnostic. This does not read underlying receipts, check live revocation/current ledger, prove the server's assertions are true, or certify compliance. A different valid key, altered payload, mixed scope or unsupported schema fails closed. Keep historical anchor scope/validity metadata and protect provenance, re-identification and retention according to auditor policy. No automated trust refresh; rotate via controlled downtime/reprovision and separate authorized historical anchor store.

## Standalone offline dashboard
Build the existing web project with npm run build, then open apps/web/dist/audit.html locally. Use "Authenticate a signed snapshot" to select the independently obtained PUBLIC anchor and signed snapshot separately. The actual browser uses WebCrypto Ed25519 and canonical bytes; only successful validation labels "Snapshot signature authenticated", shows reported historical statuses and hashed details. Changed files clear prior result; failed or unsupported browsers display no authenticated rows. Existing unsigned synthetic/CLI summary section remains explicitly unauthenticated, not merged into signed snapshot. No upload or persisted key/summary data. Use the CLI on browsers without Ed25519 support.

## External readiness gates
Actual IdP, authenticated human approval/MFA, independent native whole model-host policy/custody and KMS/HSM, independently controlled audit key/anchor provenance and revocation, transparency/retention, power-loss/operational review, independent external security audit and consenting real pilots remain necessary. No production service, external auditor approval or legal certification provided.
