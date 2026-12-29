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
const after='Entire new file\n';
async function fixture(t){
 if(process.platform!=='linux'){t.skip('Linux broker durability prototype');return null;}
 const base=await mkdtemp(join(tmpdir(),'receipt-create-'));t.after(()=>rm(base,{recursive:true,force:true}));
 const root=join(base,'run'),vault=join(base,'vault'),anchor=join(vault,'trusted-keys.json'),opts={operatorKeyDir:vault};
 await initializeBrokerWorkspace(root,['notes.txt'],vault);const target=join(root,'workspace','notes.txt');
 const w=await createBrokerWriter(root,anchor);
 const p=await w.proposeTextChange('notes.txt','create',after),review=await reviewTextProposal(root,p.proposalId,opts);
 await approveTextProposal(root,p.proposalId,review.reviewDigest,opts);
 return {root,anchor,opts,target,id:p.proposalId};
}
for(const [stage,published,observed,canObserve] of [['temp_synced',false,'BEFORE',false],['target_linked',true,'UNAVAILABLE',false],['before_receipt_commit',true,'AFTER',false],['receipt_committed',true,'AFTER',true]]){
 test('actual create process exit at '+stage+' never exposes partial target',async t=>{
  const f=await fixture(t);if(!f)return;
  await assert.rejects(exec(process.execPath,[helper,f.root,f.anchor,f.id,stage]),e=>e.code===79);
  if(published)assert.equal(await readFile(f.target,'utf8'),after);else await assert.rejects(readFile(f.target),e=>e.code==='ENOENT');
  const r=await inspectBrokerReconciliation(f.root,f.id,f.opts);
  assert.equal(r.observedState,observed);assert.equal(r.receiptStatus,'INDETERMINATE');assert.equal(r.reservation,'PRESENT_VALID');assert.equal(r.mutationLock,'PRESENT');
  assert.equal((await readdir(join(f.root,'workspace'))).some(n=>n.endsWith('.tmp')),['temp_synced','target_linked'].includes(stage));
  if(canObserve)assert.equal((await observeTextAfter(f.root,f.id,f.opts)).overall,'VERIFIED');
  else await assert.rejects(observeTextAfter(f.root,f.id,f.opts));
  if(published)await rm(f.target);
  const w=await createBrokerWriter(f.root,f.anchor);assert.equal((await w.applyApprovedTextChange(f.id)).overall,'NOT_CHECKED');
  await assert.rejects(readFile(f.target),e=>e.code==='ENOENT');
 });
}
test('create publication never overwrites independently created target, normal create leaves one exact name',async t=>{
 const f=await fixture(t);if(!f)return;
 const w=await createBrokerWriter(f.root,f.anchor,{checkpoint:async stage=>{if(stage==='temp_synced')await writeFile(f.target,'Other contents\n');}});
 assert.equal((await w.applyApprovedTextChange(f.id)).overall,'NOT_CHECKED');
 assert.equal(await readFile(f.target,'utf8'),'Other contents\n');
 assert.equal((await w.applyApprovedTextChange(f.id)).overall,'NOT_CHECKED');
});
test('normal protected create publishes exact bytes and removes temporary alias',async t=>{
 const f=await fixture(t);if(!f)return;
 const w=await createBrokerWriter(f.root,f.anchor);assert.equal((await w.applyApprovedTextChange(f.id)).overall,'INDETERMINATE');
 assert.equal(await readFile(f.target,'utf8'),after);assert.deepEqual(await readdir(join(f.root,'workspace')),['notes.txt']);
 assert.equal((await observeTextAfter(f.root,f.id,f.opts)).overall,'VERIFIED');
});
test('atomic link itself refuses last-moment destination collision after precheck',async t=>{
 if(process.platform!=='linux'){t.skip('Linux broker durability prototype');return;}
 const base=await mkdtemp(join(tmpdir(),'receipt-link-race-'));t.after(()=>rm(base,{recursive:true,force:true}));
 const {makeGuard}=await import('../packages/integrations/coding/src/files.mjs');
 const g=await makeGuard(base,undefined,{allowName:n=>n==='notes.txt'});
 const path=join(base,'notes.txt');
 await assert.rejects(g.createTextAtomic('notes.txt',Buffer.from(after),1024,{beforeRename:()=>writeFile(path,'Exact other bytes\n')}));
 assert.equal(await readFile(path,'utf8'),'Exact other bytes\n');
 assert.deepEqual(await readdir(base),['notes.txt']);
});
