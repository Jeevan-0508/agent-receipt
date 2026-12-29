# Phase 4A — operator-held custody and rootless isolation preview

**Experimental Linux confinement proof, not an enterprise deployment or security audit.** Phase 3A proved exact human-approved text changes with distinct role keys, but all those keys were accessible to the same OS identity. Phase 4A moves operator keys and the authoritative public trust anchor outside the agent workspace. In the verified rootless Linux process-tree experiment, the confined SDK agent and its MCP writer cannot read the operator keys, cannot rewrite the public trust anchor, and cannot use an operator signing endpoint because none is exposed.

This does **not** make an unconfined Codex/Claude process running as the same host user secure. The proof confines the synthetic SDK client and its writer; a writer-only launcher does not confine its parent host, other tools or unrelated processes. A production deployment must independently restrict the entire agent identity/process tree and protect replay state, service authentication, role custody and audit infrastructure. No Windows account settings, real production keys, HSM, remote signing service or global host hooks are configured here.

## Design and threat boundary

| Component | Custody and responsibility |
|---|---|
| Operator principal | Private local key in separate operator vault; only exact reviewed proposal digest can be approved via operator CLI. |
| Independent observer | Other private key in operator vault; operator CLI reads actual before/after bytes and creates bound observations. |
| Agent wrapper | Only its own private agent key in disposable run root; can sign execution claims, never principal/observer records. |
| Operator trust | Authoritative PUBLIC trust map in vault, matching run's initial public copy. Rootless launcher mounts only this public file read-only over the run copy; final independent operator verification should use this authoritative map. Never mount the vault directory. |

The role provider contract returns validated signed records, not key bytes. It restricts principal to approval, observer to before/after and agent to execution; checks distinct trusted public keys, role identity, profile and record kind. It is an in-process interface used only by validated operator/writer workflows, **not an unrestricted network or MCP signing oracle**. The protected writer never receives operator private-key paths. Operator CLI passes vault path explicitly, constrains it to a fresh separate sibling path, confirms that the public anchors match and that the provisioned key matches the independently trusted public key. Protected workspace metadata records custody mode, not the vault location. The existing legacy Phase 3A same-user preview still works and must not be presented as protected custody.

Receipt format and exact approval/replay semantics are unchanged. Signed receipt validation alone does not establish hardware custody or actual process identity; the separate proof and operator provisioning establish the tested boundary. A malicious confined actor with the agent key and workspace access may forge its own agent execution claims, modify its writable fixture outside the MCP wrapper or roll back approval markers. It cannot create a valid new principal approval/observer signature under the mounted independent trust map. Observer signatures assert measured bytes, not causal exclusivity. Protected durable replay ledger, isolated real host, durable identity provisioning/revocation and centrally controlled observation are later gates.

## Prerequisites and capability proof

Linux, Node 20+, compatible system layout with /usr binaries/libs, /usr/bin/unshare, /usr/bin/bwrap with nested-userns disable and assert options, unprivileged user/PID/mount/IPC/UTS/network namespaces enabled. No sudo, account modification or privilege escalation; fail closed if unavailable. The verified cloud test used uid 1000, effective caps absent, NoNewPrivs 1, Seccomp 2; kernel 6.18.64, bubblewrap 0.12.0, Node 24.24.0. Direct bubblewrap --unshare-all failed because loopback netlink setup was unavailable; the fixed launcher instead uses outer rootless unshare --user --map-root-user --net, followed by bubblewrap's mount/user/PID namespaces, disabled nested userns, cleared env, dropped capabilities, isolated tmp/proc/dev. It has only loopback in /proc/net/dev, no host network interfaces or public service. The numeric UID 0 seen inside the mapped user namespace is not host root; effective capabilities are zero. No OS settings were changed.

The launcher mounts only the repository packages/dependencies/node executable read-only, /usr read-only for system libs/binaries, generated run directory read-write, one authoritative public trust file read-only, scoped proc/dev and private tmp. Operator vault directory is not mounted. Protected root and vault must be new separate siblings outside this source checkout and system/runtime mounts. Do not copy private keys into the run or a mounted path, or relocate the vault after provisioning.

## Operator walkthrough

From this checkout, install locked dependencies:

```bash
npm ci
```

Choose two **absolute, absent sibling directories** under a private local scratch parent (outside real repositories, this source checkout, synced drives, /usr, /opt and other mounted/system locations). Substitute their actual paths for RUN and VAULT. Use only generated test text, never sensitive data.

```bash
node cli/text-preview.mjs init-protected --run-dir RUN --targets README.md,notes.txt --operator-key-dir VAULT
```

The operator vault contains only principal.pem, observer.pem and the authoritative PUBLIC trusted-keys.json. Only agent.pem is in RUN/keys. The duplicate public RUN/trusted-keys.json is not authoritative independently; the fixed launcher checks equality and overlays the vault public trust file read-only. No private keys are ever printed. Do not copy, log, archive or upload generated vault/run directories.

To exercise actual Linux confinement automatically:

```bash
node --test tests/protected-custody.test.mjs tests/protected-isolation.test.mjs
```

The test launches the **entire disposable SDK client plus its MCP server children** under the fixed sandbox, verifies separate key denial and host-view restrictions, tries unauthorized proposal apply and protected operator calls, then obtains the human-scoped exact approval in separate operator CLI processes outside the sandbox. The contained SDK client applies, sees INDETERMINATE and denied replay. Outside observer verifies actual bytes and signs; contained read-only verifier sees VERIFIED using the read-only authoritative trust file. The fixture uses synthetic generated keys and text and cleans temporary runs. On Windows or unavailable rootless namespace prerequisites, explicitly skip the Linux proof, not the portable role-provider tests; do not enable developer mode or elevate privileges to avoid skips.

### Optional writer-only Linux launcher (not whole-host isolation)

Use only in isolated disposable host configuration, with host approval settings unchanged:

```bash
node scripts/protected-text-host.mjs --run-dir RUN --trusted-keys VAULT/trusted-keys.json
```

This runs one protected MCP writer over stdio (two tools: propose_text_change and apply_approved_text_change). It rejects missing/substituted public anchor or legacy run and fails without an unconfined fallback. The host/model process spawning this writer is **not confined by the command**, so do not treat this as securing that host from reading the vault; use a genuinely independently restricted host identity/process tree for such deployment. There is deliberately no generic arbitrary-process launcher or public signing endpoint.

Operator commands for any exact proposal ID:

```bash
node cli/text-preview.mjs review --run-dir RUN --proposal-id UUID --operator-key-dir VAULT
node cli/text-preview.mjs approve --run-dir RUN --proposal-id UUID --review-digest DIGEST --operator-key-dir VAULT
node cli/text-preview.mjs observe-after --run-dir RUN --proposal-id UUID --operator-key-dir VAULT
```

The first command displays exact before/after bytes only to operator terminal; never send this preview or private keys to a model, telemetry, logs or shared storage. Review the exact digest and sign explicitly for each proposal. A rejected/stale/expired/replayed proposal requires new explicit approval. The external operator must use the authoritative public VAULT/trusted-keys.json for separate final receipt verification, e.g.:

```bash
node packages/integrations/mcp/src/stdio-verifier.mjs --evidence-dir RUN/evidence --trusted-keys VAULT/trusted-keys.json
```

Connect this in an operator-controlled read-only MCP session and call verify_receipt with the returned receipt filename. Never trust a map supplied by the agent or copied from untrusted evidence. Do not mount operator keys into any agent process.

## Actual adversarial proof and future gate

The confined SDK client attempts key reads from the run, known generated operator vault path and /proc/1/root view (all rejected); attempted outside-path write rejected, source mount read-only, authoritative trust file cannot be written or unlinked, host sentinel environment absent, effective caps zero, nested user namespace creation denied, only loopback network. The agent-side role provider refuses principal and observer types; operator workflow rejects missing or guessed external vault; no approval/observation/sign endpoint exposed by MCP. Independent outside operator review/approval and observer complete a real, bounded synthetic file change. Mismatched/absent authoritative anchor and legacy run protected launch reject. The fixed standalone writer launcher also passes its actual SDK tool-call test. These are assertions on the tested Linux process tree, not proofs of resistance to a kernel exploit, host administrator or unconfined process of the same host user.

Next: independent long-lived role identity/key custody or HSM/service with operator-authenticated policy (never generic signing oracle), restrict entire real model host/tool identity, protect replay/approval state from the agent with durable transactional boundary and revocation, independent observation of real approved effects, then opt-in redacted project-local host context. No global interception, private prompts, network deployment, publication or regulatory claim.
