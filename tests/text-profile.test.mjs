import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {sha256,generateSigner,signRecord} from '../packages/core/src/index.mjs';
import {TEXT_ROLES,makeTextAction,makeTextPayload,makeTextPackage,verifyTextPackage} from '../packages/core/src/text-profile.mjs';
function fixture(op='create'){
 const keys=Object.fromEntries(Object.entries(TEXT_ROLES).map(([role,id])=>[role,generateSigner(id)]));
 const trust=Object.fromEntries(Object.values(keys).map(k=>[k.id,k.publicKey]));
 const action=makeTextAction(randomUUID(),randomUUID(),op,sha256('README.md'),op==='create'?null:sha256('old'),sha256('new'));
 const reviewDigest=sha256('review'),before=signRecord(makeTextPayload('before',action,{at:'2026-12-28T10:00:00.000Z',observedHash:action.beforeHash,reviewDigest}),keys.observer);
 const grant=signRecord(makeTextPayload('approval',action,{issuedAt:'2026-12-28T10:01:00.000Z',expiresAt:'2026-12-28T10:11:00.000Z',beforeDigest:before.digest,reviewDigest}),keys.principal);
 const exec=signRecord(makeTextPayload('execution',action,{at:'2026-12-28T10:02:00.000Z',approvalDigest:grant.digest,beforeDigest:before.digest,status:'applied',beforeHash:action.beforeHash,afterHash:action.afterHash}),keys.agent);
 const after=signRecord(makeTextPayload('after',action,{at:'2026-12-28T10:03:00.000Z',executionDigest:exec.digest,observedHash:action.afterHash}),keys.observer);
 return {keys,trust,action,grant,before,exec,after,pkg:makeTextPackage(action,grant,[before,exec,after])};
}
const verify=(f,p=f.pkg,trust=f.trust)=>verifyTextPackage(p,{trustedKeys:trust});
test('create and replace separately verify without file contents or names',()=>{
 for(const op of ['create','replace']){const f=fixture(op);assert.equal(verify(f).overall,'VERIFIED');assert.ok(!JSON.stringify(f.pkg).includes('README.md'));}
});
test('missing observer remains indeterminate and wrong observed hash fails',()=>{
 const f=fixture();
 assert.equal(verify(f,makeTextPackage(f.action,f.grant,[f.before,f.exec])).overall,'INDETERMINATE');
 const wrong=signRecord({...f.after.payload,observedHash:null},f.keys.observer);
 assert.equal(verify(f,makeTextPackage(f.action,f.grant,[f.before,f.exec,wrong])).overall,'FAILED');
});
test('signed review digest mismatch cannot authorize',()=>{
 const f=fixture(),wrong=signRecord({...f.grant.payload,reviewDigest:sha256('other')},f.keys.principal);
 assert.equal(verify(f,makeTextPackage(f.action,wrong,[f.before])).overall,'FAILED');
});
test('role collision, swapped proposals and tampered target fail',()=>{
 const f=fixture(),g=fixture();assert.equal(verify(f,f.pkg,{...f.trust,[TEXT_ROLES.observer]:f.trust[TEXT_ROLES.agent]}).overall,'FAILED');
 const bad=structuredClone(f.pkg);bad.authorization.payload.action.targetHash=sha256('other.txt');assert.equal(verify(f,bad).overall,'FAILED');
 assert.equal(verify(f,makeTextPackage(f.action,f.grant,[f.before,g.exec])).overall,'FAILED');
});
test('invalid creation/replacement and no-op are unsupported',()=>{
 for(const [op,before,after] of [['delete',sha256('old'),sha256('new')],['create',sha256('old'),sha256('new')],['replace',null,sha256('new')],['replace',sha256('same'),sha256('same')]])
  assert.throws(()=>makeTextAction(randomUUID(),randomUUID(),op,sha256('name'),before,after));
});
