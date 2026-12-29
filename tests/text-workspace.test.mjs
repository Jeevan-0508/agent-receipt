import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm,symlink,link,rename,mkdir,unlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createPrivateKey} from 'node:crypto';
import {signRecord,sha256} from '../packages/core/src/index.mjs';
import {TEXT_ROLES,makeTextPayload,verifyTextPackage} from '../packages/core/src/text-profile.mjs';
import {initializeTextWorkspace,createTextWriter,reviewTextProposal,approveTextProposal,rejectTextProposal,observeTextAfter} from '../packages/integrations/text/src/workflow.mjs';
async function fixture(t){
 const parent=await mkdtemp(join(tmpdir(),'receipt-text-'));t.after(()=>rm(parent,{recursive:true,force:true}));
 const root=join(parent,'run');await initializeTextWorkspace(root,['README.md','notes.txt','other.md']);
 await writeFile(join(root,'workspace','README.md'),'Original\n');await writeFile(join(parent,'sentinel.txt'),'untouched');
 const trust=JSON.parse(await readFile(join(root,'trusted-keys.json'),'utf8'));
 return {root,parent,trust,writer:await createTextWriter(root)};
}
const path=(f,name)=>join(f.root,'workspace',name);
const read=p=>readFile(p,'utf8');
async function approved(f,name,op,text){
 const p=await f.writer.proposeTextChange(name,op,text);assert.equal(p.status,'AWAITING_HUMAN_REVIEW');
 const review=await reviewTextProposal(f.root,p.proposalId);
 await approveTextProposal(f.root,p.proposalId,review.reviewDigest);return p.proposalId;
}
test('real diverse create and replace require separate human preview/digest approvals in same workspace',async t=>{
 const f=await fixture(t);
 const p=await f.writer.proposeTextChange('README.md','replace','# Updated documentation\n');
 assert.equal(p.status,'AWAITING_HUMAN_REVIEW');assert.equal(await read(path(f,'README.md')),'Original\n');
 assert.ok(!JSON.stringify(p).includes('Original'));
 assert.equal((await f.writer.applyApprovedTextChange(p.proposalId)).overall,'NOT_CHECKED');
 const review=await reviewTextProposal(f.root,p.proposalId);
 assert.equal(review.beforeText,'Original\n');assert.equal(review.afterText,'# Updated documentation\n');
 await assert.rejects(approveTextProposal(f.root,p.proposalId,'a'.repeat(64)));
 await approveTextProposal(f.root,p.proposalId,review.reviewDigest);
 const applied=await f.writer.applyApprovedTextChange(p.proposalId);assert.equal(applied.overall,'INDETERMINATE');
 assert.equal(await read(path(f,'README.md')),'# Updated documentation\n');
 assert.equal((await observeTextAfter(f.root,p.proposalId)).overall,'VERIFIED');
 const second=await approved(f,'notes.txt','create','A different text file\n');
 assert.notEqual(second,p.proposalId);
 assert.equal((await f.writer.applyApprovedTextChange(second)).overall,'INDETERMINATE');
 assert.equal((await observeTextAfter(f.root,second)).overall,'VERIFIED');assert.equal(await read(path(f,'notes.txt')),'A different text file\n');
 assert.equal(await read(join(f.parent,'sentinel.txt')),'untouched');
 const receipt=await read(join(f.root,'evidence',`receipt-${second}.json`));
 for(const forbidden of ['notes.txt','A different text file',f.root,'PRIVATE KEY'])assert.ok(!receipt.includes(forbidden));
 assert.equal(verifyTextPackage(JSON.parse(receipt),{trustedKeys:f.trust}).overall,'VERIFIED');
});
test('rejected proposal cannot be approved or applied; fresh proposal can be approved',async t=>{
 const f=await fixture(t),p=await f.writer.proposeTextChange('README.md','replace','Rejected');
 const r=await reviewTextProposal(f.root,p.proposalId);await rejectTextProposal(f.root,p.proposalId);
 await assert.rejects(approveTextProposal(f.root,p.proposalId,r.reviewDigest));
 assert.equal((await f.writer.applyApprovedTextChange(p.proposalId)).overall,'NOT_CHECKED');assert.equal(await read(path(f,'README.md')),'Original\n');
 const next=await approved(f,'README.md','replace','Fresh');assert.notEqual(next,p.proposalId);assert.equal((await f.writer.applyApprovedTextChange(next)).overall,'INDETERMINATE');
});
test('stale preview rejects approval; stale approved action refuses change',async t=>{
 const f=await fixture(t),p=await f.writer.proposeTextChange('README.md','replace','Next');
 const r=await reviewTextProposal(f.root,p.proposalId);await writeFile(path(f,'README.md'),'manual');
 await assert.rejects(approveTextProposal(f.root,p.proposalId,r.reviewDigest));
 const id=await approved(f,'README.md','replace','Next');await writeFile(path(f,'README.md'),'another');
 assert.equal((await f.writer.applyApprovedTextChange(id)).overall,'NOT_CHECKED');assert.equal(await read(path(f,'README.md')),'another');
});
test('same target concurrent proposals and restart do not apply stale or replayed action',async t=>{
 const f=await fixture(t),a=await approved(f,'README.md','replace','First'),b=await approved(f,'README.md','replace','Second'),other=await createTextWriter(f.root);
 const rr=await Promise.all([f.writer.applyApprovedTextChange(a),other.applyApprovedTextChange(b)]);
 assert.equal(rr.filter(r=>r.overall==='INDETERMINATE').length,1);assert.equal(rr.filter(r=>r.overall==='NOT_CHECKED').length,1);
 const restart=await createTextWriter(f.root);assert.equal((await restart.applyApprovedTextChange(a)).overall,'NOT_CHECKED');assert.equal((await restart.applyApprovedTextChange(b)).overall,'NOT_CHECKED');
});
test('disallowed names, operations, no-op, excessive bytes and unsafe controls are refused',async t=>{
 const f=await fixture(t);
 for(const args of [['../README.md','replace','x'],['C:/README.md','replace','x'],['CON.txt','create','x'],['script.js','create','x'],['unlisted.md','create','x'],['README.md','delete','x'],['README.md','replace','Original\n'],['notes.txt','create','a'.repeat(16385)],['notes.txt','create','\u001b[31munsafe'],['notes.txt','create','\ud800']])
   assert.equal((await f.writer.proposeTextChange(...args)).overall,'NOT_CHECKED');
 assert.equal(await read(path(f,'README.md')),'Original\n');
});
test('creation collision, hardlink escape and altered observation fail safely',async t=>{
 const f=await fixture(t),id=await approved(f,'notes.txt','create','new');await writeFile(path(f,'notes.txt'),'external');
 assert.equal((await f.writer.applyApprovedTextChange(id)).overall,'NOT_CHECKED');assert.equal(await read(path(f,'notes.txt')),'external');
 const linked=await approved(f,'README.md','replace','new');await link(path(f,'README.md'),join(f.parent,'outside.md'));
 assert.equal((await f.writer.applyApprovedTextChange(linked)).overall,'NOT_CHECKED');assert.equal(await read(join(f.parent,'outside.md')),'Original\n');
 const next=await approved(f,'other.md','create','observed');await f.writer.applyApprovedTextChange(next);await writeFile(path(f,'other.md'),'tampered');
 assert.equal((await observeTextAfter(f.root,next)).overall,'FAILED');
});
test('symlink target cannot redirect reviewed change and replaced workspace denied',async t=>{
 const f=await fixture(t),id=await approved(f,'README.md','replace','new');
 await unlink(path(f,'README.md'));await writeFile(join(f.parent,'outside.md'),'Original\n');
 try{await symlink(join(f.parent,'outside.md'),path(f,'README.md'),'file');}catch(e){if(process.platform==='win32'&&['EPERM','EACCES'].includes(e.code)){t.skip('Windows denied symlink creation');return;}throw e;}
 assert.equal((await f.writer.applyApprovedTextChange(id)).overall,'NOT_CHECKED');assert.equal(await read(join(f.parent,'outside.md')),'Original\n');
});
test('workspace replacement is rejected by started writer independently of symlink capability',async t=>{
 const f=await fixture(t),id=await approved(f,'README.md','replace','next');
 await rename(join(f.root,'workspace'),join(f.root,'old-workspace'));await mkdir(join(f.root,'workspace'));await writeFile(path(f,'README.md'),'Original\n');
 assert.equal((await f.writer.applyApprovedTextChange(id)).overall,'NOT_CHECKED');assert.equal(await read(path(f,'README.md')),'Original\n');
});
test('stale approved attempt consumes approval: restoring original bytes cannot revive it',async t=>{
 const f=await fixture(t),id=await approved(f,'README.md','replace','next');
 await writeFile(path(f,'README.md'),'outside edit');assert.equal((await f.writer.applyApprovedTextChange(id)).overall,'NOT_CHECKED');
 await writeFile(path(f,'README.md'),'Original\n');const freshProcess=await createTextWriter(f.root);
 assert.equal((await freshProcess.applyApprovedTextChange(id)).overall,'NOT_CHECKED');
 assert.equal(await read(path(f,'README.md')),'Original\n');
});
test('successful approval cannot be reused even if original bytes are restored',async t=>{
 const f=await fixture(t),id=await approved(f,'README.md','replace','next');
 assert.equal((await f.writer.applyApprovedTextChange(id)).overall,'INDETERMINATE');
 await writeFile(path(f,'README.md'),'Original\n');
 assert.equal((await (await createTextWriter(f.root)).applyApprovedTextChange(id)).overall,'NOT_CHECKED');
 assert.equal(await read(path(f,'README.md')),'Original\n');
});

test('genuinely signed expired text approval is consumed and cannot write',async t=>{
 const f=await fixture(t),id=await approved(f,'README.md','replace','next');
 const base=join(f.root,'proposals',id),original=JSON.parse(await read(join(base,'approval.json')));
 const action=original.payload.action,reviewDigest=original.payload.reviewDigest;
 const signing=async role=>({id:TEXT_ROLES[role],privateKey:createPrivateKey(await readFile(join(f.root,'keys',role+'.pem')))});
 const before=signRecord(makeTextPayload('before',action,{at:'2020-01-01T10:00:00.000Z',observedHash:action.beforeHash,reviewDigest}),await signing('observer'));
 const expired=signRecord(makeTextPayload('approval',action,{issuedAt:'2020-01-01T10:01:00.000Z',expiresAt:'2020-01-01T10:11:00.000Z',beforeDigest:before.digest,reviewDigest}),await signing('principal'));
 await writeFile(join(base,'review.json'),JSON.stringify(before));await writeFile(join(base,'approval.json'),JSON.stringify(expired));
 assert.equal((await f.writer.applyApprovedTextChange(id)).error,'approval_invalid_or_expired');
 assert.equal(await read(path(f,'README.md')),'Original\n');assert.ok(await read(join(base,'consumed.json')));
});
test('unavailable independent observer leaves text receipt indeterminate',async t=>{
 const f=await fixture(t),id=await approved(f,'README.md','replace','next');
 await unlink(join(f.root,'keys','observer.pem'));
 const r=await f.writer.applyApprovedTextChange(id);assert.equal(r.overall,'INDETERMINATE');
 await assert.rejects(observeTextAfter(f.root,id));
 assert.equal(verifyTextPackage(JSON.parse(await read(join(f.root,'evidence',r.receipt))),{trustedKeys:f.trust}).overall,'INDETERMINATE');
});
