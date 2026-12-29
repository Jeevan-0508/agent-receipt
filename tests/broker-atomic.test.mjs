import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {initializeBrokerWorkspace,createBrokerWriter,reviewTextProposal,approveTextProposal,observeTextAfter,inspectBrokerReconciliation} from '../packages/integrations/text/src/workflow.mjs';
const exec=promisify(execFile),helper=fileURLToPath(new URL('./helpers/atomic-broker-exit.mjs',import.meta.url));
const before='Before - longer bytes\n',after='After\n';
async function fixture(t){
 if(process.platform!=='linux'){t.skip('Linux broker durability prototype');return null;}
 const base=await mkdtemp(join(tmpdir(),'receipt-atomic-'));t.after(()=>rm(base,{recursive:true,force:true}));
 const root=join(base,'run'),vault=join(base,'vault'),anchor=join(vault,'trusted-keys.json'),opts={operatorKeyDir:vault};
 await initializeBrokerWorkspace(root,['README.md'],vault);const target=join(root,'workspace','README.md');await writeFile(target,before);
 const w=await createBrokerWriter(root,anchor);
 const p=await w.proposeTextChange('README.md','replace',after),review=await reviewTextProposal(root,p.proposalId,opts);
 await approveTextProposal(root,p.proposalId,review.reviewDigest,opts);
 return {root,anchor,opts,target,id:p.proposalId};
}
for(const [stage,content,observed,canObserve] of [['temp_synced',before,'BEFORE',false],['target_renamed',after,'AFTER',false],['before_receipt_commit',after,'AFTER',false],['receipt_committed',after,'AFTER',true]]){
 test('actual process exit at '+stage+' preserves exact target and blocks replay',async t=>{
  const f=await fixture(t);if(!f)return;
  await assert.rejects(exec(process.execPath,[helper,f.root,f.anchor,f.id,stage]),e=>e.code===79);
  assert.equal(await readFile(f.target,'utf8'),content);
  const inspection=await inspectBrokerReconciliation(f.root,f.id,f.opts);
  assert.equal(inspection.observedState,observed);assert.equal(inspection.receiptStatus,'INDETERMINATE');
  assert.equal(inspection.reservation,'PRESENT_VALID');assert.equal(inspection.mutationLock,'PRESENT');
  assert.equal(inspection.automaticRecovery,false);
  assert.equal(JSON.stringify(inspection).includes(content.trim()),false);
  assert.equal((await readdir(join(f.root,'workspace'))).some(n=>n.endsWith('.tmp')),stage==='temp_synced');
  const w=await createBrokerWriter(f.root,f.anchor);
  assert.equal((await w.verifyTextReceipt(f.id)).overall,'INDETERMINATE');
  if(canObserve)assert.equal((await observeTextAfter(f.root,f.id,f.opts)).overall,'VERIFIED');
  else await assert.rejects(observeTextAfter(f.root,f.id,f.opts));
  await writeFile(f.target,before);
  assert.equal((await w.applyApprovedTextChange(f.id)).overall,'NOT_CHECKED');
  assert.equal(await readFile(f.target,'utf8'),before);
 });
}
test('protected atomic replacement succeeds normally, leaves no temp or lock',async t=>{
 const f=await fixture(t);if(!f)return;
 const w=await createBrokerWriter(f.root,f.anchor);
 assert.equal((await w.applyApprovedTextChange(f.id)).overall,'INDETERMINATE');
 assert.equal(await readFile(f.target,'utf8'),after);
 assert.deepEqual(await readdir(join(f.root,'workspace')),['README.md']);
 const inspect=await inspectBrokerReconciliation(f.root,f.id,f.opts);
 assert.equal(inspect.observedState,'AFTER');assert.equal(inspect.mutationLock,'ABSENT');assert.equal(inspect.reservation,'PRESENT_VALID');
});
test('atomic temp checkpoint precondition drift denies protected rename',async t=>{
 const f=await fixture(t);if(!f)return;
 const w=await createBrokerWriter(f.root,f.anchor,{checkpoint:async stage=>{if(stage==='temp_synced')await writeFile(f.target,'Operator edit\n');}});
 assert.equal((await w.applyApprovedTextChange(f.id)).overall,'NOT_CHECKED');
 assert.equal(await readFile(f.target,'utf8'),'Operator edit\n');
 assert.equal((await inspectBrokerReconciliation(f.root,f.id,f.opts)).observedState,'OTHER');
 assert.equal((await w.applyApprovedTextChange(f.id)).overall,'NOT_CHECKED');
});
test('post rename exception leaves partial evidence, held lock, consumed marker and no fabricated execution',async t=>{
 const f=await fixture(t);if(!f)return;
 const w=await createBrokerWriter(f.root,f.anchor,{checkpoint:stage=>{if(stage==='target_renamed')throw new Error('injected exception');}});
 assert.equal((await w.applyApprovedTextChange(f.id)).overall,'NOT_CHECKED');
 assert.equal(await readFile(f.target,'utf8'),after);
 const inspect=await inspectBrokerReconciliation(f.root,f.id,f.opts);
 assert.equal(inspect.receiptStatus,'INDETERMINATE');assert.equal(inspect.mutationLock,'PRESENT');
 await assert.rejects(observeTextAfter(f.root,f.id,f.opts));
});
test('read-only reconcile reports corrupted/missing ledger conservatively, never shares text',async t=>{
 const f=await fixture(t);if(!f)return;
 const w=await createBrokerWriter(f.root,f.anchor);await w.applyApprovedTextChange(f.id);
 const marker=join(f.root,'ledger','consumed-'+f.id+'.json');
 await writeFile(marker,'invalid');
 const bad=await inspectBrokerReconciliation(f.root,f.id,f.opts);
 assert.equal(bad.receiptStatus,'NOT_CHECKED');assert.equal(bad.reservation,'PRESENT_INVALID');
 await rm(marker);
 const gone=await inspectBrokerReconciliation(f.root,f.id,f.opts);
 assert.equal(gone.reservation,'ABSENT');assert.equal(gone.receiptStatus,'NOT_CHECKED');
 await assert.rejects(inspectBrokerReconciliation(f.root,f.id,{}));
});
test('operator CLI reconciliation contains no text, mutates no state',async t=>{
 const f=await fixture(t);if(!f)return;
 const cli=fileURLToPath(new URL('../cli/text-preview.mjs',import.meta.url));
 const result=await exec(process.execPath,[cli,'inspect-reconciliation','--run-dir',f.root,'--proposal-id',f.id,'--operator-key-dir',f.opts.operatorKeyDir]);
 const r=JSON.parse(result.stdout);assert.equal(r.observedState,'BEFORE');assert.equal(r.reservation,'ABSENT');assert.equal(r.automaticRecovery,false);
 assert.equal(result.stdout.includes(before.trim()),false);assert.equal(await readFile(f.target,'utf8'),before);
});
test('authoritative trust drift at synced temp checkpoint denies rename and consumes attempt',async t=>{
 const f=await fixture(t);if(!f)return;
 const saved=JSON.parse(await readFile(f.anchor,'utf8')),keys=Object.keys(saved);
 const w=await createBrokerWriter(f.root,f.anchor,{checkpoint:async stage=>{if(stage==='temp_synced')await writeFile(f.anchor,JSON.stringify({...saved,[keys[0]]:saved[keys[1]]}));}});
 assert.equal((await w.applyApprovedTextChange(f.id)).overall,'NOT_CHECKED');assert.equal(await readFile(f.target,'utf8'),before);
 await writeFile(f.anchor,JSON.stringify(saved));
 const inspection=await inspectBrokerReconciliation(f.root,f.id,f.opts);
 assert.equal(inspection.reservation,'PRESENT_VALID');assert.equal(inspection.receiptStatus,'INDETERMINATE');
 assert.equal((await w.applyApprovedTextChange(f.id)).overall,'NOT_CHECKED');
});
test('intact receipt and reservation cannot validate reconciliation against tampered stored signed grant',async t=>{
 const f=await fixture(t);if(!f)return;
 const w=await createBrokerWriter(f.root,f.anchor);await w.applyApprovedTextChange(f.id);await observeTextAfter(f.root,f.id,f.opts);
 const grantPath=join(f.root,'proposals',f.id,'approval.json'),approval=JSON.parse(await readFile(grantPath,'utf8'));approval.signature='A'.repeat(86);
 await writeFile(grantPath,JSON.stringify(approval));
 const r=await inspectBrokerReconciliation(f.root,f.id,f.opts);
 assert.equal(r.reservation,'PRESENT_INVALID');assert.equal(r.receiptStatus,'NOT_CHECKED');
});
