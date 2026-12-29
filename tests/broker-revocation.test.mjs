import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {verifyRecord} from '../packages/core/src/index.mjs';
import {initializeBrokerWorkspace,createBrokerWriter,reviewTextProposal,approveTextProposal,observeTextAfter,inspectBrokerReconciliation,revokeBrokerApproval} from '../packages/integrations/text/src/workflow.mjs';
const exec=promisify(execFile),cli=fileURLToPath(new URL('../cli/text-preview.mjs',import.meta.url));
async function fixture(t){
 if(process.platform!=='linux'){t.skip('Linux broker durability prototype');return null;}
 const base=await mkdtemp(join(tmpdir(),'receipt-revoke-'));t.after(()=>rm(base,{recursive:true,force:true}));
 const root=join(base,'run'),vault=join(base,'vault'),anchor=join(vault,'trusted-keys.json'),opts={operatorKeyDir:vault};
 await initializeBrokerWorkspace(root,['README.md'],vault);const target=join(root,'workspace','README.md');await writeFile(target,'Before\n');
 const w=await createBrokerWriter(root,anchor);
 const p=await w.proposeTextChange('README.md','replace','After\n'),r=await reviewTextProposal(root,p.proposalId,opts);
 const grant=await approveTextProposal(root,p.proposalId,r.reviewDigest,opts);
 return {root,anchor,opts,target,id:p.proposalId,digest:grant.approvalDigest,w};
}
test('exact signed revocation wins slot, denies apply and replay after restart',async t=>{
 const f=await fixture(t);if(!f)return;
 await assert.rejects(revokeBrokerApproval(f.root,f.id,'0'.repeat(64),f.opts));
 await assert.rejects(revokeBrokerApproval(f.root,f.id,f.digest,{}));
 const result=await revokeBrokerApproval(f.root,f.id,f.digest,f.opts);
 assert.equal(result.status,'revoked');
 const marker=JSON.parse(await readFile(join(f.root,'ledger','consumed-'+f.id+'.json'),'utf8'));
 const trust=JSON.parse(await readFile(f.anchor,'utf8'));
 assert.equal(verifyRecord(marker,trust).status,'VERIFIED');
 assert.equal(marker.payload.binding.approvalDigest,f.digest);assert.equal(marker.payload.binding.proposalId,f.id);
 assert.equal((await inspectBrokerReconciliation(f.root,f.id,f.opts)).reservation,'REVOKED');
 await assert.rejects(revokeBrokerApproval(f.root,f.id,f.digest,f.opts));
 for(const w of [f.w,await createBrokerWriter(f.root,f.anchor)])assert.equal((await w.applyApprovedTextChange(f.id)).overall,'NOT_CHECKED');
 assert.equal(await readFile(f.target,'utf8'),'Before\n');
});
test('successful apply cannot be revoked retroactively; verified receipt remains intact',async t=>{
 const f=await fixture(t);if(!f)return;
 assert.equal((await f.w.applyApprovedTextChange(f.id)).overall,'INDETERMINATE');
 await assert.rejects(revokeBrokerApproval(f.root,f.id,f.digest,f.opts));
 assert.equal((await observeTextAfter(f.root,f.id,f.opts)).overall,'VERIFIED');
 assert.equal((await f.w.verifyTextReceipt(f.id)).overall,'VERIFIED');
});
test('concurrent CLI revocation and writer apply have exactly one exclusive decision winner',async t=>{
 const f=await fixture(t);if(!f)return;
 const [r,a]=await Promise.allSettled([exec(process.execPath,[cli,'revoke','--run-dir',f.root,'--proposal-id',f.id,'--approval-digest',f.digest,'--operator-key-dir',f.opts.operatorKeyDir]),f.w.applyApprovedTextChange(f.id)]);
 const revoked=r.status==='fulfilled',applied=a.status==='fulfilled'&&a.value.overall==='INDETERMINATE';
 assert.notEqual(revoked,applied);
 assert.equal(await readFile(f.target,'utf8'),applied?'After\n':'Before\n');
 assert.equal((await inspectBrokerReconciliation(f.root,f.id,f.opts)).reservation,revoked?'REVOKED':'PRESENT_VALID');
});
test('tampered revocation signature is not recognized, presence still denies apply',async t=>{
 const f=await fixture(t);if(!f)return;
 await revokeBrokerApproval(f.root,f.id,f.digest,f.opts);
 const path=join(f.root,'ledger','consumed-'+f.id+'.json'),marker=JSON.parse(await readFile(path,'utf8'));
 marker.payload.binding.approvalDigest='0'.repeat(64);await writeFile(path,JSON.stringify(marker));
 assert.equal((await inspectBrokerReconciliation(f.root,f.id,f.opts)).reservation,'PRESENT_INVALID');
 assert.equal((await f.w.applyApprovedTextChange(f.id)).overall,'NOT_CHECKED');
 assert.equal(await readFile(f.target,'utf8'),'Before\n');
});
test('valid signed revocation cannot be substituted to a second proposal under same authority',async t=>{
 const f=await fixture(t);if(!f)return;
 await revokeBrokerApproval(f.root,f.id,f.digest,f.opts);
 const p=await f.w.proposeTextChange('README.md','replace','Different\n'),r=await reviewTextProposal(f.root,p.proposalId,f.opts);
 await approveTextProposal(f.root,p.proposalId,r.reviewDigest,f.opts);
 const marker=await readFile(join(f.root,'ledger','consumed-'+f.id+'.json'));
 await writeFile(join(f.root,'ledger','consumed-'+p.proposalId+'.json'),marker);
 const inspection=await inspectBrokerReconciliation(f.root,p.proposalId,f.opts);
 assert.equal(inspection.reservation,'PRESENT_INVALID');
 assert.equal((await f.w.applyApprovedTextChange(p.proposalId)).overall,'NOT_CHECKED');
 assert.equal(await readFile(f.target,'utf8'),'Before\n');
});
