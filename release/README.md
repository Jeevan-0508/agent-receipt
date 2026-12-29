# Agent Receipt local pilot release candidate (0.1.0-beta.5)

Not production certified. Linux non-root, loopback-only by design. This bundle has **no generated credentials, keys, user state or node_modules**. Runtime versions are separately locked; Node 22–24 required, actual verification on Node 24. Offline audit HTML is prebuilt, so no frontend build tooling needed.

## Install from verified bundle
1. Compare externally delivered ZIP SHA-256 with your trusted release channel. Extract into a fresh private directory; inspect names, do not extract unknown archive paths. Before installing, run:
   ```sh
   node scripts/release-manifest.mjs verify .
   ```
   Manifest verifies exact local bytes/file inventory; not cryptographic publisher identity. A modified archive and modified manifest can agree, so verify externally supplied archive hash first. Do not treat this as signed SBOM attestation.
2. Run locally in disposable extracted directory:
   ```sh
   npm ci --omit=dev --ignore-scripts
   npm audit --omit=dev
   ```
   Direct and transitive runtime dependencies are locked in package-lock.json; no global installation. Registry access only as needed for dependency installation. Inspect SBOM and dependency-inventory.json; registry license files arrive with packages. Existing source MIT, dependency licenses listed separately, offline HTML includes bundled client-side library notices/licensing references.
3. For synthetic test proof (Linux with OpenSSL + unprivileged user namespaces/bubblewrap available):
   ```sh
   node --test --test-name-pattern='actual confined SDK actor|signs dedicated redacted|actual signed TLS history' tests/pilot-tls.test.mjs
   ```
   Tests generate ephemeral credentials in private temp directories, no production data, no global CA, no exterior service. If namespaces unavailable do not claim actor proof. This is a fixed test harness, not actual native model host integration.
4. Read docs/LOCAL_PILOT_SERVICE.md, docs/LOCAL_DEPLOYMENT_REFERENCE.md, docs/SIGNED_PILOT_AUDIT_SNAPSHOT.md and docs/PILOT_RECOVERY_AND_READINESS.md. Fill pilot-config.example.json as a NEW PRIVATE config (template intentionally invalid; no default cert/key/JWKS). Validate with node cli/pilot-service.mjs check-config --config ABSOLUTE_PATH. This validates exact config shape and pinned identity policy, not private file provisioning/readiness. Only explicit HTTPS for pilot deployment reference, no public exposure.
5. Provision a dedicated non-root service account and private sibling state directories with authorized operator separate key provisioning. Reference agent-receipt-pilot.service.example is not installed or activated. Review actual environment/paths, policy and external gates first. No automated system changes.

Optional actual Keycloak proof: see docs/KEYCLOAK_INTEGRATION_PROOF.md and docs/KEYCLOAK_LIVE_INTROSPECTION.md for official verified distribution and opt-in online status/PKCE tests. No Keycloak executable, live realm, credentials or automatic external server download included. Default offline JWT mode remains limited; online test mode loopback-only.

## Contents and safety
- Locked prod runtime library and scoped CLIs; no scripts that install/start service automatically.
- Bundled offline dashboard: open audit.html locally, independent public anchor required for signed snapshot verification.
- JSON schemas, canonical snapshot semantic verifier, dependency inventory and npm-generated normalized CycloneDX SBOM.
- Only fixed synthetic test helpers; no private data/model credentials.
- Operational recovery intentionally creates completely fresh run/key identities and preserves historical signed snapshot only. Never copy active ledger/proposals/keys back to writable service.

Actual synthetic Keycloak password+TOTP PKCE and all-five-role OpenBao Transit proof are optional commands in the bundled tests; bring independently verified local binaries and follow EXTERNAL_AUDIT_SIGNING and LOCAL_PILOT_SERVICE. No provider binaries or credentials included. Production IdP/MFA/KMS, whole native model-host isolation, external security review, real pilot consent/operations, hardware/rollback protection and publication approval remain prerequisites.

Beta.5 adds an explicit agent-only MCP stdio client and readiness/session hardening. See LOCAL_PILOT_SERVICE and the bundled design for configuration. New tests: `node --test tests/pilot-agent-bridge.test.mjs tests/pilot-session-binding.test.mjs tests/pilot-provider-readiness.test.mjs`. Actual genuine Keycloak/OpenBao provider proof results in docs refer to beta.4; updated optional proof tests bundled but current candidate uses deterministic TLS fixtures after the cloud reset. Fresh native Codex/Claude host with approved authentication and independently isolated deployment remains unverified. No new install or global configuration was attempted on user device.
