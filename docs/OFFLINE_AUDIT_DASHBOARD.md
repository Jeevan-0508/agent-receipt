# Phase 5A — offline operator receipt audit

## What this preview is (and is not)

A practical read-only operator dashboard for redacted results of deterministic signature/evidence verification. The existing original booking workbench is retained, with an optional link to the new audit. The audit ships as one standalone offline HTML file including JS/CSS; it uses system fonts and no external assets, no HTTP server, backend, upload, network access, signing, approval, execution, mutation or private key access. No local/session storage, telemetry or raw receipt content is retained by the dashboard.

**Important:** a browser-imported summary is unsigned. The browser validates the bounded summary schema and status consistency, never verifies original signatures from an arbitrary summary. The word “Verified” in the UI is explicitly a disposition **reported by the local Node verifier**, under the operator's separately supplied public trust. A valid-looking fabricated summary might contain reported VERIFIED; the reader labels all imports not independently authenticated and cannot detect a schema-consistent forgery. Verify the original receipts with the local CLI and independently established trust to obtain authoritative evidence checks. Do not use the report alone as proof. Ledger/reservation, revocation, actual identity custody, host confinement, real-world truth, compliance and universal activity coverage remain NOT_CHECKED. Phase4C and later gates are not implemented by a dashboard.

## Open the built offline reader

The deliverable audit.html can be saved locally and opened directly in a modern browser as file://. Built-in sample is explicitly synthetic, generated from actual signed test booking, coding and text fixtures using the same deterministic Node verification core, then reduced to redacted status data. It is not a live operational feed. The sample contains 8 inputs, 7 distinct rows, one collapsed duplicate, 3 reported VERIFIED, 1 FAILED, 2 INDETERMINATE and 1 NOT_CHECKED; conflicting variants are shown separately.

Use the clickable status totals or disposition/evidence-profile filters, search by pseudonymous package/evidence reference, profile or finding label, and select any receipt row to inspect six verification dispositions, known code counts and missing-check context. The conflict filter highlights different canonical fingerprints claiming the same package ref; this may represent differing observations or tampering and is not automatically fraud. Exact same canonical evidence within the same trust-set report collapses with its count; unreadable entries without a fingerprint remain distinct. Export produces the full redacted summary (all inputs, not merely the currently visible filter). Clear removes current report from memory; reload synthetic sample or import another summary. Reports are not merged across differently provisioned trust sets.

## Verify explicitly selected receipt files locally (operator only)

Node 20+ from this source checkout. Keep receipt packages in a dedicated operator-owned evidence directory (not home or broad project). Provision a **separate independent trusted PUBLIC key map outside that evidence directory**, from the operator vault or another authorized out-of-band public trust source. Do not use package-embedded key hints as authority and never provide private keys. CLI rejects trust located inside evidence root; it loads trusted keys once at startup and verifies each file against that immutable map. Operator is responsible for trust correctness; a maliciously chosen trust map is not validated against real identities. Explicit input names only, up to 100 flat JSON filenames, <=1 MB per receipt; no directory crawling, recursion or arbitrary shell commands. Regular-file identity/link checks and limits reduce accidental scope escape, not hostile local directory races.

Example:

```bash
node cli/audit-summary.mjs --evidence-dir "/absolute/evidence" --trusted-keys "/absolute/operator-public-trust.json" -- receipt.json receipt-other.json > audit-summary.json
```

On Windows use full quoted absolute paths. Save stdout as **UTF-8** JSON (PowerShell 7 or a UTF-8 no-BOM write, not UTF-16 from legacy shell redirection). Output contains only minimized deterministic summary data; stderr is generic and excludes paths/keys/receipt data. The command never writes or mutates evidence. Invalid/unreadable/oversized/missing/unsupported packages report NOT_CHECKED, bad signatures or contradictions FAILED, insufficient evidence INDETERMINATE; no false VERIFIED based on unsupported profile or embedded key. Supported profiles remain booking demo, fixed synthetic coding and bounded text-workspace. This report does not inspect protected broker ledger state; for that use the protected broker receipt check and independently provisioned trust. For a meaningful independent cross-check, validate each original receipt and trust anchor rather than relying on exported report alone.

Click **Import redacted summary** in the HTML and select audit-summary.json, not the original receipt or trust/key file. Browser limits file size to 1 MB, strict schema only, rejects any extra raw fields or inconsistent verified statuses/duplicate summaries; previous valid report preserved if failed import. Importing another report replaces the current one and does not display its filename. Do not select private raw files: an accidentally selected invalid file may briefly be parsed in local memory prior to rejection but is never displayed, persisted or transmitted. Clearing report removes retained summary state; normal browser and OS behavior is outside product control.

## Redacted report format and privacy

[Machine-readable schema](../schemas/v0.1/audit-summary.schema.json) and stricter semantic validator in report-schema.mjs enforce fixed fields, known status/finding-code/profile enum, count/size caps, status consistency, all six dimensions verified for a reported VERIFIED, no unknown/raw fields and matching duplicate fingerprints. Source marker, mode, generated timestamp and trust-set reference are present. Each row has only known claimed profile, canonical evidence SHA-256 fingerprint, hashed claimed package identity (if valid), six reported statuses, fixed known diagnostic code counts, generic input error or null, broker ledger status NOT_CHECKED. No raw fields, file names or absolute paths, signer IDs, private/public key values, raw messages, timestamps from payload, prompts or original action details. Hashes of low-entropy labels, identity or known receipts may be guessable/linkable; pseudonymization is not anonymity. Handle exported summaries as sensitive when appropriate.

Source code and summary dashboard use the existing Node core and MCP bounded local verification dispatch: no second browser crypto implementation, no model judgment. The browser never accepts raw trust configuration as an input. An imported summary is **not authenticated**, even if it matches the schema and claims a synthetic mode. No browser storage used; no HTTP requests made by the offline audit (CSP connect-src none). Opening the separate original workbench leaves the audit experience.

## Development and validation

```bash
npm ci
npm test
npm run lint
npm run typecheck
npm run secret-scan
npm run build
npm run test:packages
npm run test:e2e
npm run test:audit:e2e
npm audit
```

Build preserves apps/web/dist/index.html and writes standalone apps/web/dist/audit.html with all scripts/styles inline and restrictive offline CSP; no server needed to use audit HTML. The original demo's Manrope/DM Mono typography is self-hosted from Fontsource 6.0.0 Latin WOFF2 with original SIL OFL licences (public/font-licenses), eliminating an existing failed external font request without redesigning booking flows. No additional product package dependencies. For local test Chromium specify PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH if needed. The cloud system Chromium wrapper lacked its actual binary; Playwright CDN denied download. QA used temporary npm-packaged Chromium headless 158.0.1 in /tmp, not a product dependency. Actual Chromium file URL E2E exercised filtering, search, details, invalid import retention, strict valid import, schema-consistent fabricated-summary label, full redacted export, clear/sample, mobile viewport, accessible controls, no HTTP page requests and no local/session storage; desktop/mobile screenshots captured. Existing workbench seven-scenario E2E passed after self-hosting exact font families.

This is Phase5A operator-facing read-only preview. Earlier actual Codex and independent Qwen tool trials are separately documented; no new model-host, Windows or enterprise identity/revocation proof is implied by the dashboard.
