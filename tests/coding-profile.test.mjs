import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { generateSigner, signRecord, sha256 } from '../packages/core/src/index.mjs';
import { ROLES, BEFORE, AFTER, makeAction, makePayload, makePackage, verifyCodingPackage } from '../packages/core/src/coding-profile.mjs';

function fixture() {
  const keys=Object.fromEntries(Object.entries(ROLES).map(([role,id])=>[role,generateSigner(id)]));
  const trust=Object.fromEntries(Object.values(keys).map(k=>[k.id,k.publicKey]));
  const action=makeAction(randomUUID(),randomUUID());
  const before=signRecord(makePayload('before',action,{at:'2026-12-28T10:00:00.000Z',observedHash:sha256(BEFORE)}),keys.observer);
  const grant=signRecord(makePayload('approval',action,{issuedAt:'2026-12-28T10:01:00.000Z',expiresAt:'2026-12-28T10:11:00.000Z',beforeDigest:before.digest}),keys.principal);
  const execution=signRecord(makePayload('execution',action,{at:'2026-12-28T10:02:00.000Z',approvalDigest:grant.digest,beforeDigest:before.digest,status:'applied',beforeHash:sha256(BEFORE),afterHash:sha256(AFTER)}),keys.agent);
  const after=signRecord(makePayload('after',action,{at:'2026-12-28T10:03:00.000Z',executionDigest:execution.digest,observedHash:sha256(AFTER)}),keys.observer);
  return {keys,trust,action,grant,before,execution,after,pkg:makePackage(action,grant,[before,execution,after])};
}
function verify(f,pkg=f.pkg,trust=f.trust){return verifyCodingPackage(pkg,{trustedKeys:trust});}
test('coding profile verifies exact approved action and independently observed post-state',()=>{
  const f=fixture(); const r=verify(f); assert.equal(r.overall,'VERIFIED');
  assert.equal(r.authorization.status,'VERIFIED');assert.equal(r.outcome.status,'VERIFIED');assert.equal(r.completeness,'VERIFIED');
});
test('missing execution and missing post evidence are distinct indeterminate outcomes',()=>{
  const f=fixture();
  for(const records of [[f.before],[f.before,f.execution]]) {
    const r=verify(f,makePackage(f.action,f.grant,records));assert.equal(r.overall,'INDETERMINATE');assert.equal(r.outcome.status,'INDETERMINATE');
  }
});
test('tampering signed payload, manifest or swapping runs cannot verify',()=>{
  const f=fixture(),g=fixture();
  const tampered=structuredClone(f.pkg);tampered.records[1].payload.afterHash='a'.repeat(64);
  assert.equal(verify(f,tampered).overall,'FAILED');
  const manifest=structuredClone(f.pkg);manifest.manifest.packageId=g.pkg.manifest.packageId;
  assert.equal(verify(f,manifest).overall,'FAILED');
  const cross=makePackage(f.action,f.grant,[f.before,g.execution,f.after]);
  assert.equal(verify(f,cross).overall,'FAILED');
});
test('same key in role trust, unknown signers, and incorrect observer are rejected',()=>{
  const f=fixture();
  const same={...f.trust,[ROLES.observer]:f.trust[ROLES.agent]};
  assert.equal(verify(f,f.pkg,same).overall,'FAILED');
  const unknown=structuredClone(f.pkg);unknown.records[2].signer='unknown';
  assert.equal(verify(f,unknown).overall,'FAILED');
  const fake=signRecord(f.after.payload,f.keys.agent);
  assert.equal(verify(f,makePackage(f.action,f.grant,[f.before,f.execution,fake])).overall,'FAILED');
});
test('signed outcome mismatch remains failed, not merely indeterminate',()=>{
  const f=fixture();
  const wrong=signRecord({...f.after.payload,observedHash:'a'.repeat(64)},f.keys.observer);
  assert.equal(verify(f,makePackage(f.action,f.grant,[f.before,f.execution,wrong])).outcome.status,'FAILED');
});
test('execution outside approval time window is authorization failure',()=>{
  const f=fixture();
  const expired=signRecord({...f.execution.payload,at:'2026-12-28T10:12:00.000Z'},f.keys.agent);
  const r=verify(f,makePackage(f.action,f.grant,[f.before,expired]));
  assert.equal(r.overall,'FAILED');assert.equal(r.authorization.status,'FAILED');
});
test('failed action cannot be reported verified and extra records are rejected',()=>{
  const f=fixture();
  const failed=signRecord({...f.execution.payload,status:'failed',afterHash:null},f.keys.agent);
  assert.equal(verify(f,makePackage(f.action,f.grant,[f.before,failed])).overall,'FAILED');
  assert.equal(verify(f,makePackage(f.action,f.grant,[f.before,f.execution,f.after,f.after])).overall,'FAILED');
});
test('null placeholder is malformed, not a missing observation',()=>{
  const f=fixture();
  assert.equal(verify(f,makePackage(f.action,f.grant,[f.before,null])).overall,'FAILED');
  assert.equal(verify(f,makePackage(f.action,f.grant,[f.before,f.execution,null])).overall,'FAILED');
});
