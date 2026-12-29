import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { createPublicKey } from 'node:crypto';
import { join, resolve } from 'node:path';
import { TextDecoder } from 'node:util';
import { MAX_PACKAGE_BYTES, verifyPackage, STATUS, sha256 } from '../../../core/src/index.mjs';
import { CODING_PROFILE, CODING_VERSION, verifyCodingPackage } from '../../../core/src/coding-profile.mjs';
import { TEXT_PROFILE, TEXT_VERSION, verifyTextPackage } from '../../../core/src/text-profile.mjs';

const MAX_TRUST_BYTES = 64_000;
const MAX_FINDINGS = 64;
const PROFILE = 'agent-receipt.demo.v1';
const VERSION = '0.1.0';
const UTF8 = new TextDecoder('utf-8', { fatal: true });
const STATUSES = new Set(Object.values(STATUS));
const ERROR = Object.freeze({
  invalidName: 'invalid_filename', unavailable: 'file_unavailable',
  large: 'package_too_large', json: 'invalid_json', profile: 'unsupported_profile'
});

class ReadFailure extends Error {
  constructor(code) { super(code); this.code = code; }
}

function sameFile(a, b) { return a.dev === b.dev && a.ino === b.ino; }
function regular(st) { return st.isFile() && !st.isSymbolicLink() && st.nlink === 1n; }

async function readBounded(path, maxBytes) {
  let handle;
  try {
    const before = await lstat(path, { bigint: true });
    if (!regular(before)) throw new ReadFailure(ERROR.unavailable);
    if (before.size > BigInt(maxBytes)) throw new ReadFailure(ERROR.large);
    // NOFOLLOW is available on POSIX; pre/open/post identity checks remain
    // necessary there and also protect ordinary races on Windows.
    const extra = process.platform === 'win32' ? 0 : (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
    handle = await open(path, constants.O_RDONLY | extra);
    const opened = await handle.stat({ bigint: true });
    if (!regular(opened) || !sameFile(before, opened)) throw new ReadFailure(ERROR.unavailable);
    if (opened.size > BigInt(maxBytes)) throw new ReadFailure(ERROR.large);
    const buffer = Buffer.alloc(maxBytes + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset > maxBytes) throw new ReadFailure(ERROR.large);
    const after = await handle.stat({ bigint: true });
    const pathAfter = await lstat(path, { bigint: true });
    if (!regular(after) || !regular(pathAfter) || !sameFile(opened, pathAfter) ||
        !sameFile(opened, after) || opened.size !== after.size ||
        opened.mtimeNs !== after.mtimeNs || opened.ctimeNs !== after.ctimeNs || BigInt(offset) !== after.size) {
      throw new ReadFailure(ERROR.unavailable);
    }
    try { return JSON.parse(UTF8.decode(buffer.subarray(0, offset))); }
    catch { throw new ReadFailure(ERROR.json); }
  } catch (error) {
    if (error instanceof ReadFailure) throw error;
    throw new ReadFailure(ERROR.unavailable);
  } finally { await handle?.close().catch(() => {}); }
}

function checkTrust(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid_trust_configuration');
  const entries = Object.entries(value);
  if (!entries.length || entries.length > 128) throw new Error('invalid_trust_configuration');
  const keys = Object.create(null);
  for (const [id, publicKey] of entries) {
    if (!id || id.length > 256 || ['__proto__', 'constructor', 'prototype'].includes(id) ||
        typeof publicKey !== 'string' || publicKey.length > 256 || !/^[A-Za-z0-9_-]+$/.test(publicKey)) {
      throw new Error('invalid_trust_configuration');
    }
    try {
      const bytes = Buffer.from(publicKey, 'base64url');
      if (bytes.toString('base64url') !== publicKey) throw new Error();
      const key = createPublicKey({ key: bytes, format: 'der', type: 'spki' });
      if (key.asymmetricKeyType !== 'ed25519' || !key.export({ format: 'der', type: 'spki' }).equals(bytes)) throw new Error();
    } catch { throw new Error('invalid_trust_configuration'); }
    keys[id] = publicKey;
  }
  return Object.freeze(keys);
}

function failure(error) {
  return { overall: STATUS.NOT_CHECKED, integrity: STATUS.NOT_CHECKED, signatures: STATUS.NOT_CHECKED,
    authorization: STATUS.NOT_CHECKED, outcome: STATUS.NOT_CHECKED, completeness: STATUS.NOT_CHECKED,
    findingCounts: {}, error };
}

function summarize(result) {
  const clean = (status) => STATUSES.has(status) ? status : STATUS.NOT_CHECKED;
  const counts = Object.create(null);
  for (const finding of [...(result.authorization?.findings ?? []), ...(result.recordResults ?? [])]) {
    const code = finding?.code;
    if (typeof code !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(code)) continue;
    if (Object.hasOwn(counts, code)) counts[code]++;
    else if (Object.keys(counts).length < MAX_FINDINGS) counts[code] = 1;
  }
  return { overall: clean(result.overall), integrity: clean(result.integrity), signatures: clean(result.signatures),
    authorization: clean(result.authorization?.status), outcome: clean(result.outcome?.status),
    completeness: clean(result.completeness), findingCounts: counts };
}

function validName(name) {
  return typeof name === 'string' && name.length <= 128 &&
    /^[A-Za-z0-9][A-Za-z0-9._-]*\.json$/.test(name) &&
    !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])\./i.test(name);
}

// The core evaluates one booking execution and one provider acknowledgement.
// The preview refuses ambiguous or extended workflows rather than implying
// that additional actions have also been authorized.
function supportedScope(pkg) {
  if (pkg?.manifest?.version !== VERSION || pkg?.manifest?.profile !== PROFILE) return false;
  if (pkg?.authorization?.payload?.action !== 'hotel.book' || !Array.isArray(pkg.records)) return false;
  let bookings = 0, acknowledgements = 0, searches = 0;
  for (const record of pkg.records) {
    if (record?.payload?.kind === 'provider_ack') acknowledgements++;
    else if (record?.payload?.kind === 'execution' && record.payload.action?.type === 'hotel.book') bookings++;
    else if (record?.payload?.kind === 'execution' && record.payload.action?.type === 'hotel.search') searches++;
    else return false;
  }
  return bookings <= 1 && acknowledgements <= 1 && searches <= 1;
}

export async function createLocalVerifier({ evidenceDir, trustedKeysPath } = {}) {
  if (typeof evidenceDir !== 'string' || !evidenceDir || typeof trustedKeysPath !== 'string' || !trustedKeysPath) {
    throw new Error('invalid_verifier_configuration');
  }
  let root, rootStat, trustPath, trustedKeys;
  try {
    root = await realpath(resolve(evidenceDir));
    rootStat = await lstat(root, { bigint: true });
    if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) throw new Error();
    trustPath = await realpath(resolve(trustedKeysPath));
    trustedKeys = checkTrust(await readBounded(trustPath, MAX_TRUST_BYTES));
  } catch { throw new Error('invalid_verifier_configuration'); }

  async function rootUnchanged() {
    try {
      const current = await lstat(root, { bigint: true });
      return current.isDirectory() && !current.isSymbolicLink() && sameFile(rootStat, current) &&
        (await realpath(root)) === root;
    } catch { return false; }
  }

  async function checkFile(filename,withAudit=false) {
    let identity={profile:'unsupported',packageRef:null,fingerprint:null};
    const done=result=>withAudit?{...identity,result}:result;
    if (!validName(filename)) return done(failure(ERROR.invalidName));
    const path = join(root, filename);
    if (!(await rootUnchanged())) return done(failure(ERROR.unavailable));
    try {
      if (path === trustPath) return done(failure(ERROR.unavailable));
      const pkg = await readBounded(path, MAX_PACKAGE_BYTES);
      if (!(await rootUnchanged())) return done(failure(ERROR.unavailable));
      if(withAudit){
        const manifest=pkg?.manifest;
        const profile=manifest?.version===VERSION?({[PROFILE]:'booking-demo',[CODING_PROFILE]:'coding-preview',[TEXT_PROFILE]:'text-workspace'}[manifest.profile]??'unsupported'):'unsupported';
        identity.profile=['booking-demo','coding-preview','text-workspace'].includes(profile)?profile:'unsupported';
        try{
          identity.fingerprint=sha256(pkg);
          if(identity.profile!=='unsupported'&&typeof manifest.packageId==='string'&&manifest.packageId.length>0&&manifest.packageId.length<=256){
            identity.packageRef=sha256({profile:identity.profile,packageId:manifest.packageId});
          }
        }catch{/* No safe canonical identity: keep nullable references. */}
      }
      if (pkg?.manifest?.profile === TEXT_PROFILE && pkg.manifest.version === TEXT_VERSION) {
        return done(summarize(verifyTextPackage(pkg, { trustedKeys })));
      }
      if (pkg?.manifest?.profile === CODING_PROFILE && pkg.manifest.version === CODING_VERSION) {
        return done(summarize(verifyCodingPackage(pkg, { trustedKeys })));
      }
      if (!supportedScope(pkg)) return done(failure(ERROR.profile));
      return done(summarize(verifyPackage(pkg, { trustedKeys })));
    } catch (error) {
      return done(failure(error instanceof ReadFailure ? error.code : ERROR.unavailable));
    }
  }
  return Object.freeze({
    verifyFile:filename=>checkFile(filename),
    auditFile:filename=>checkFile(filename,true),
    trustReference:()=>sha256(trustedKeys)
  });
}
