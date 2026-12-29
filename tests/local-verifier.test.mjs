import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, symlink, rename, link } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildScenario } from '../packages/core/src/scenarios.mjs';
import { createLocalVerifier } from '../packages/integrations/mcp/src/local-verifier.mjs';

async function fixture(t, name = 'valid-booking') {
  const root = await mkdtemp(join(tmpdir(), 'receipt-preview-'));
  t.after(() => rm(root, {recursive:true, force:true}));
  const evidenceDir = join(root, 'evidence'); await mkdir(evidenceDir);
  const pkg = buildScenario(name);
  const trustedKeysPath = join(root, 'trusted.json');
  await writeFile(trustedKeysPath, JSON.stringify(pkg.keyHints));
  await writeFile(join(evidenceDir, 'receipt.json'), JSON.stringify(pkg));
  return {root,evidenceDir,pkg,trustedKeysPath, verifier:await createLocalVerifier({evidenceDir,trustedKeysPath})};
}

test('valid signed package returns separate minimized verification dispositions', async t => {
  const f=await fixture(t); const result=await f.verifier.verifyFile('receipt.json');
  assert.equal(result.overall,'VERIFIED');assert.equal(result.authorization,'VERIFIED');assert.equal(result.outcome,'VERIFIED');
  assert.equal(result.integrity,'VERIFIED');assert.equal(result.signatures,'VERIFIED');assert.equal(result.completeness,'VERIFIED');
  const serialized=JSON.stringify(result);
  for(const secret of ['staywell://','room-berlin','did:receipt:','booking-sandbox','principal','18000']) assert.equal(serialized.includes(secret),false);
});
test('modified signed payload fails despite unchanged embedded keys', async t=>{
  const f=await fixture(t);f.pkg.records[1].payload.action.amountCents=19000;
  await writeFile(join(f.evidenceDir,'receipt.json'),JSON.stringify(f.pkg));
  assert.equal((await f.verifier.verifyFile('receipt.json')).overall,'FAILED');
});
test('indeterminate outcome remains distinct from failed and verified', async t=>{
  const f=await fixture(t,'missing-provider-confirmation');const r=await f.verifier.verifyFile('receipt.json');
  assert.equal(r.overall,'INDETERMINATE'); assert.equal(r.outcome,'INDETERMINATE');
});
test('embedded public keys cannot grant trust and trust is not replaced after startup', async t=>{
  const f=await fixture(t);const attacker=buildScenario('valid-booking');
  await writeFile(join(f.evidenceDir,'receipt.json'),JSON.stringify(attacker));await writeFile(f.trustedKeysPath,JSON.stringify(attacker.keyHints));
  assert.equal((await f.verifier.verifyFile('receipt.json')).overall,'FAILED');
});
test('unsupported evidence profile cannot be reported verified', async t=>{
  const f=await fixture(t);f.pkg.manifest.profile='unknown.profile';await writeFile(join(f.evidenceDir,'receipt.json'),JSON.stringify(f.pkg));
  assert.equal((await f.verifier.verifyFile('receipt.json')).error,'unsupported_profile');
});
test('traversal, invalid paths and missing files fail without exposing path', async t=>{
  const f=await fixture(t);
  for(const name of ['../trusted.json','/etc/passwd','x\\y.json','anything.txt','nested/receipt.json','missing.json','C:\\Windows\\test.json','C:/Windows/test.json','receipt.json:stream','CON.json','LPT1.json']) {
    const r=await f.verifier.verifyFile(name);assert.equal(r.overall,'NOT_CHECKED');assert.ok(r.error);assert.equal(JSON.stringify(r).includes(f.root),false);
  }
  assert.equal((await f.verifier.verifyFile('receipt.json')).overall,'VERIFIED');
});
test('symlink to a valid receipt outside the evidence root is rejected without disclosing paths', async t=>{
  const f=await fixture(t);
  const outside=join(f.root,'outside.json');
  await writeFile(outside,JSON.stringify(f.pkg));
  try {
    await symlink(outside,join(f.evidenceDir,'link.json'),'file');
  } catch (error) {
    if (process.platform === 'win32' && ['EPERM','EACCES'].includes(error?.code)) {
      t.skip('Windows denied creation of a file symlink; Developer Mode or elevated privilege required to exercise this check.');
      return;
    }
    throw error;
  }
  const r=await f.verifier.verifyFile('link.json');
  assert.equal(r.overall,'NOT_CHECKED');
  assert.equal(r.error,'file_unavailable');
  assert.equal(JSON.stringify(r).includes(f.root),false);
});
test('oversized and invalid JSON fail closed', async t=>{
  const f=await fixture(t);await writeFile(join(f.evidenceDir,'large.json'),' '.repeat(1_000_001));await writeFile(join(f.evidenceDir,'bad.json'),'{bad');
  assert.equal((await f.verifier.verifyFile('large.json')).error,'package_too_large');assert.equal((await f.verifier.verifyFile('bad.json')).error,'invalid_json');
});
test('empty or invalid trust config is rejected during server startup', async t=>{
  const f=await fixture(t);await writeFile(f.trustedKeysPath,'{}');await assert.rejects(createLocalVerifier({evidenceDir:f.evidenceDir,trustedKeysPath:f.trustedKeysPath}));
});
test('a replaced evidence root and hard-linked files are rejected', async t=>{
  const f=await fixture(t); await link(f.trustedKeysPath,join(f.evidenceDir,'hardlink.json'));
  assert.equal((await f.verifier.verifyFile('hardlink.json')).overall,'NOT_CHECKED');
  await rename(f.evidenceDir,join(f.root,'original')); await mkdir(f.evidenceDir);
  await writeFile(join(f.evidenceDir,'receipt.json'),JSON.stringify(f.pkg));
  assert.equal((await f.verifier.verifyFile('receipt.json')).overall,'NOT_CHECKED');
});
test('invalid public key configurations fail closed', async t=>{
  const f=await fixture(t);
  for (const raw of ['{"key":"a"}','{"__proto__":"a"}','[]','null']) {
    await writeFile(f.trustedKeysPath,raw);
    await assert.rejects(createLocalVerifier({evidenceDir:f.evidenceDir,trustedKeysPath:f.trustedKeysPath}),/invalid_verifier_configuration/);
  }
});
test('multiple booking actions or provider acknowledgements are outside single-booking verifier scope', async t=>{
  const f=await fixture(t);
  const pkg=structuredClone(f.pkg);
  pkg.records.push(structuredClone(pkg.records[1]));
  pkg.manifest.recordCount++;
  await writeFile(join(f.evidenceDir,'multi-booking.json'),JSON.stringify(pkg));
  assert.equal((await f.verifier.verifyFile('multi-booking.json')).error,'unsupported_profile');
  const ack=structuredClone(f.pkg);
  ack.records.push(structuredClone(ack.records[2]));
  ack.manifest.recordCount++;
  await writeFile(join(f.evidenceDir,'multi-ack.json'),JSON.stringify(ack));
  assert.equal((await f.verifier.verifyFile('multi-ack.json')).error,'unsupported_profile');
});
