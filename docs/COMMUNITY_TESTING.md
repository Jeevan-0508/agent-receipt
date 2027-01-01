# Community testing: Independent verifier interoperability

Independent reproduction and constructive criticism are welcome.

## Independent verification

Use a fresh clone and run from its repository root. The clean-room path requires Node.js 20+ and Python 3.12+; Python is used only for the independent verifier. Install dependencies in an isolated environment, then run both suites:

```bash
npm install
npm test
python -m venv .venv
# macOS/Linux: . .venv/bin/activate
# Windows PowerShell: .\.venv\Scripts\Activate.ps1
python -m pip install -r python/requirements.txt
python -m pytest -q python/tests
```

The shared v0.1 vectors are in [`../test-vectors/v0.1`](../test-vectors/v0.1). To compare JS and Python outputs, run the two per-vector commands in the README and compare each filename/status pair. Agreement on these deterministic fixtures checks interoperability only; it is not an independent security audit and does not establish that a real-world event occurred.

## First contribution

Run `npm install`, `npm run demo`, `npm run verify -- examples/travel-booking/package.json` and the Python verifier tests. Compare status fields across implementations; report fixture, expected and actual output, runtime versions, and commit SHA. Never include private keys or real booking data.

## Report format

- Commit SHA and environment
- Reproduction steps
- Expected and observed behavior
- Sanitized evidence or minimal fixture
- Suggested improvement (optional)

Open a focused issue at https://github.com/Jeevan-0508/agent-receipt/issues/new after checking existing reports. For suspected security vulnerabilities, use the repository's private reporting channel if available; do not publish exploit details or secrets.

No stars, endorsements, or positive reviews are requested. Negative results are equally useful.
