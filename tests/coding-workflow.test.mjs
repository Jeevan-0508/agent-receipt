import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, rename, symlink, link, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID, createPrivateKey } from 'node:crypto';
import { signRecord, sha256 } from '../packages/core/src/index.mjs';
import { ROLES, BEFORE, AFTER, verifyCodingPackage, makeAction, makePayload } from '../packages/core/src/coding-profile.mjs';
import { initializeRun, observeBefore, approveRun, createCodingWriter, observeAfter } from '../packages/integrations/coding/src/workflow.mjs';
async function fixture(t,approved=true) {
  const parent=await mkdtemp(join(tmpdir(),'coding-receipt-'));
  t.after(()=>rm(parent,{recursive:true,force:true}));
  const root=join(parent,'run'),meta=await initializeRun(root);
  await writeFile(join(parent,'sentinel.txt'),'untouched');
  if(approved){await observeBefore(root);await approveRun(root,meta.approvalId);}
  const readme=join(root,'workspace','README.md');
  const receipt=join(root,'evidence','receipt.json');
  const trust=JSON.parse(await readFile(join(root,'trusted-keys.json'),'utf8'));
  return {root,parent,meta,readme,receipt,trust};
}
const read=path=>readFile(path,'utf8');
const readJSON=async path=>JSON.parse(await read(path));
test('actual file changes only after signed approval; independent observation completes receipt',async t=>{
  const f=await fixture(t);assert.equal(await read(f.readme),BEFORE);
  const writer=await createCodingWriter(f.root);
  const r=await writer.applyApprovedChange(f.meta.approvalId);
  assert.equal(r.overall,'INDETERMINATE');assert.equal(r.receipt,'receipt.json');
  assert.equal(await read(f.readme),AFTER);assert.equal(await read(join(f.parent,'sentinel.txt')),'untouched');
  assert.equal(verifyCodingPackage(await readJSON(f.receipt),{trustedKeys:f.trust}).overall,'INDETERMINATE');
  assert.equal((await observeAfter(f.root)).overall,'VERIFIED');
  assert.equal(verifyCodingPackage(await readJSON(f.receipt),{trustedKeys:f.trust}).overall,'VERIFIED');
  assert.deepEqual(await readdir(join(f.root,'workspace')),['README.md']);
  const serialized=await read(f.receipt);assert.equal(serialized.includes(f.root),false);assert.equal(serialized.includes('PRIVATE KEY'),false);
  assert.equal(serialized.includes(BEFORE.trim()),false);assert.equal(serialized.includes(AFTER.trim()),false);
});
test('not approved, invalid ID and mismatch cannot change fixture',async t=>{
  const f=await fixture(t,false),writer=await createCodingWriter(f.root);
  for(const id of [f.meta.approvalId,randomUUID(),'../trusted-keys.json'])assert.equal((await writer.applyApprovedChange(id)).overall,'NOT_CHECKED');
  assert.equal(await read(f.readme),BEFORE);
  await observeBefore(f.root);
  await assert.rejects(approveRun(f.root,randomUUID()));
  await approveRun(f.root,f.meta.approvalId);
  assert.equal((await writer.applyApprovedChange(randomUUID())).overall,'NOT_CHECKED');
  assert.equal(await read(f.readme),BEFORE);
});
test('existing directory cannot become a fixture and invalid roots cannot start a writer',async t=>{
  const f=await fixture(t);
  await assert.rejects(initializeRun(f.parent));
  await assert.rejects(createCodingWriter(f.parent));
  assert.equal(await read(join(f.parent,'sentinel.txt')),'untouched');
});
test('simultaneous writes and fresh writer process state permit one execution only',async t=>{
  const f=await fixture(t),a=await createCodingWriter(f.root),b=await createCodingWriter(f.root);
  const results=await Promise.all([a.applyApprovedChange(f.meta.approvalId),b.applyApprovedChange(f.meta.approvalId)]);
  assert.equal(results.filter(r=>r.receipt==='receipt.json').length,1);
  assert.equal(results.filter(r=>r.overall==='NOT_CHECKED').length,1);
  const c=await createCodingWriter(f.root);
  assert.equal((await c.applyApprovedChange(f.meta.approvalId)).overall,'NOT_CHECKED');
  assert.equal(await read(f.readme),AFTER);
});
test('externally altered before-state never overwritten',async t=>{
  const f=await fixture(t);await writeFile(f.readme,'third-party edit');
  const writer=await createCodingWriter(f.root);
  assert.equal((await writer.applyApprovedChange(f.meta.approvalId)).overall,'NOT_CHECKED');
  assert.equal(await read(f.readme),'third-party edit');
});
test('observer reads actual bytes and mismatch fails offline verification',async t=>{
  const f=await fixture(t);await (await createCodingWriter(f.root)).applyApprovedChange(f.meta.approvalId);
  await writeFile(f.readme,'third-party mutation');
  assert.equal((await observeAfter(f.root)).overall,'FAILED');
  assert.equal(verifyCodingPackage(await readJSON(f.receipt),{trustedKeys:f.trust}).overall,'FAILED');
});
test('invalid signed approval is rejected without touching fixture',async t=>{
  const f=await fixture(t);
  const path=join(f.root,'approval.json'),approval=await readJSON(path);
  approval.payload.expiresAt='2030-01-01T10:00:00.000Z';await writeFile(path,JSON.stringify(approval));
  assert.equal((await (await createCodingWriter(f.root)).applyApprovedChange(f.meta.approvalId)).overall,'NOT_CHECKED');
  assert.equal(await read(f.readme),BEFORE);
});
test('pre-claimed nonce from an interrupted attempt never permits automatic retry',async t=>{
  const f=await fixture(t);await writeFile(join(f.root,'consumed.json'),'{}');
  assert.equal((await (await createCodingWriter(f.root)).applyApprovedChange(f.meta.approvalId)).overall,'NOT_CHECKED');
  assert.equal(await read(f.readme),BEFORE);
});
test('hard-linked synthetic README is not modified',async t=>{
  const f=await fixture(t);const outside=join(f.parent,'outside.md');await link(f.readme,outside);
  assert.equal((await (await createCodingWriter(f.root)).applyApprovedChange(f.meta.approvalId)).overall,'NOT_CHECKED');
  assert.equal(await read(outside),BEFORE);
});
test('symlinked README cannot redirect the approved write',async t=>{
  const f=await fixture(t);const outside=join(f.parent,'outside.md');await writeFile(outside,BEFORE);
  await unlink(f.readme);
  try{await symlink(outside,f.readme,'file');}catch(e){if(process.platform==='win32'&&['EPERM','EACCES'].includes(e.code)){t.skip('Windows denied symlink creation');return;}throw e;}
  assert.equal((await (await createCodingWriter(f.root)).applyApprovedChange(f.meta.approvalId)).overall,'NOT_CHECKED');
  assert.equal(await read(outside),BEFORE);
});
test('replaced workspace directory is refused by already-started writer',async t=>{
  const f=await fixture(t),writer=await createCodingWriter(f.root);
  await rename(join(f.root,'workspace'),join(f.root,'old-workspace'));
  await mkdir(join(f.root,'workspace'));await writeFile(f.readme,BEFORE);
  assert.equal((await writer.applyApprovedChange(f.meta.approvalId)).overall,'NOT_CHECKED');
  assert.equal(await read(f.readme),BEFORE);
});

test('correctly signed but expired approval cannot authorize a new write',async t=>{
  const f=await fixture(t);
  const action=makeAction(f.meta.runId,f.meta.approvalId);
  const signer=async role=>({id:ROLES[role],privateKey:createPrivateKey(await readFile(join(f.root,'keys',role+'.pem')))});
  const old=signRecord(makePayload('before',action,{at:'2020-01-01T10:00:00.000Z',observedHash:sha256(BEFORE)}),await signer('observer'));
  const approval=signRecord(makePayload('approval',action,{issuedAt:'2020-01-01T10:01:00.000Z',expiresAt:'2020-01-01T10:11:00.000Z',beforeDigest:old.digest}),await signer('principal'));
  await writeFile(join(f.root,'before.json'),JSON.stringify(old));
  await writeFile(join(f.root,'approval.json'),JSON.stringify(approval));
  assert.equal((await (await createCodingWriter(f.root)).applyApprovedChange(f.meta.approvalId)).error,'approval_invalid_or_expired');
  assert.equal(await read(f.readme),BEFORE);
});
test('unavailable independent observer key leaves a successful write indeterminate',async t=>{
  const f=await fixture(t);
  await unlink(join(f.root,'keys','observer.pem'));
  const writer=await createCodingWriter(f.root);
  assert.equal((await writer.applyApprovedChange(f.meta.approvalId)).overall,'INDETERMINATE');
  assert.equal(await read(f.readme),AFTER);
  await assert.rejects(observeAfter(f.root));
  assert.equal(verifyCodingPackage(await readJSON(f.receipt),{trustedKeys:f.trust}).overall,'INDETERMINATE');
});
