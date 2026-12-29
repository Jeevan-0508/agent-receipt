import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {createPrivateKey} from 'node:crypto';
import {signRecord} from '../packages/core/src/index.mjs';
import {makeTextPayload,TEXT_ROLES} from '../packages/core/src/text-profile.mjs';
import {initializeBrokerWorkspace,createBrokerWriter,createTextWriter,reviewTextProposal,approveTextProposal,observeTextAfter} from '../packages/integrations/text/src/workflow.mjs';
import {protectedLaunch} from '../packages/integrations/text/src/protected-launch.mjs';
const exec=promisify(execFile);
const helper=fileURLToPath(new URL('./helpers/interrupted-reservation.mjs',import.meta.url));
async function fixture(t){
 if(process.platform!=='linux'){t.skip('Linux broker durability prototype');return null;}
 const parent=await mkdtemp(join(tmpdir(),'receipt-broker-'));t.after(()=>rm(parent,{recursive:true,force:true}));
 const root=join(parent,'run'),vault=join(parent,'vault');await initializeBrokerWorkspace(root,['README.md'],vault);
 const anchor=join(vault,'trusted-keys.json'),target=join(root,'workspace','README.md');await writeFile(target,'Before\n');
 return {parent,root,vault,anchor,target,opts:{operatorKeyDir:vault},writer:await createBrokerWriter(root,anchor)};
}
async function approved(f,text='After\n'){
 const p=await f.writer.proposeTextChange('README.md','replace',text),r=await reviewTextProposal(f.root,p.proposalId,f.opts);
 await approveTextProposal(f.root,p.proposalId,r.reviewDigest,f.opts);return p.proposalId;
}
test('broker mode refuses ordinary writer and Phase4A workspace mount; unauthorized proposal does not touch target',async t=>{
 const f=await fixture(t);if(!f)return;
 await assert.rejects(createTextWriter(f.root));
 await assert.rejects(protectedLaunch(f.root,{trustedKeysPath:f.anchor}));
 const p=await f.writer.proposeTextChange('README.md','replace','After\n');
 assert.equal((await f.writer.applyApprovedTextChange(p.proposalId)).overall,'NOT_CHECKED');
 assert.deepEqual(await readdir(join(f.root,'ledger')),[]);
 assert.equal(await readFile(f.target,'utf8'),'Before\n');
});
test('durable protected consumed ledger binds exact grant; concurrent one action, restart still denied after operator restores pre-state',async t=>{
 const f=await fixture(t);if(!f)return;
 const id=await approved(f),second=await createBrokerWriter(f.root,f.anchor);
 const results=await Promise.all([f.writer.applyApprovedTextChange(id),second.applyApprovedTextChange(id)]);
 assert.equal(results.filter(r=>r.overall==='INDETERMINATE').length,1);assert.equal(results.filter(r=>r.overall==='NOT_CHECKED').length,1);
 const marker=JSON.parse(await readFile(join(f.root,'ledger',`consumed-${id}.json`),'utf8'));
 const approval=JSON.parse(await readFile(join(f.root,'proposals',id,'approval.json'),'utf8'));
 assert.equal(marker.approvalDigest,approval.digest);assert.equal(marker.reviewDigest,approval.payload.reviewDigest);assert.equal(marker.actionDigest,approval.payload.actionDigest);assert.equal(marker.proposalId,id);
 assert.equal((await observeTextAfter(f.root,id,f.opts)).overall,'VERIFIED');
 await writeFile(f.target,'Before\n');
 assert.equal((await (await createBrokerWriter(f.root,f.anchor)).applyApprovedTextChange(id)).error,'approval_consumed_or_unavailable');
 assert.equal(await readFile(f.target,'utf8'),'Before\n');
});
test('interrupted separate broker reservation and durable held lock deny restart and fresh overlapping action',async t=>{
 const f=await fixture(t);if(!f)return;
 const id=await approved(f,'After\n'),other=await approved(f,'Other\n');
 await exec(process.execPath,[helper,f.root,id]);
 const restart=await createBrokerWriter(f.root,f.anchor);
 assert.equal((await restart.applyApprovedTextChange(id)).error,'approval_consumed_or_unavailable');
 assert.equal((await restart.applyApprovedTextChange(other)).overall,'NOT_CHECKED');
 assert.equal(await readFile(f.target,'utf8'),'Before\n');
 assert.deepEqual((await readdir(join(f.root,'ledger'))).sort(),[`consumed-${id}.json`,`consumed-${other}.json`].sort());
 assert.ok(await readFile(join(f.root,'mutation-lock.json'),'utf8'));
});
test('operator observation and broker receipt verification refuse missing protected reservation',async t=>{
 const f=await fixture(t);if(!f)return;
 const id=await approved(f);await f.writer.applyApprovedTextChange(id);
 assert.equal((await f.writer.verifyTextReceipt(id)).overall,'INDETERMINATE');
 // Trusted harness simulates corruption of operator-owned ledger, not actor access.
 await rm(join(f.root,'ledger',`consumed-${id}.json`));
 await assert.rejects(observeTextAfter(f.root,id,f.opts));
 assert.equal((await f.writer.verifyTextReceipt(id)).overall,'NOT_CHECKED');
});

test('correctly signed expired grant consumes durable ledger and cannot change target',async t=>{
 const f=await fixture(t);if(!f)return;
 const id=await approved(f),base=join(f.root,'proposals',id),original=JSON.parse(await readFile(join(base,'approval.json'),'utf8'));
 const action=original.payload.action,reviewDigest=original.payload.reviewDigest;
 const signing=async role=>({id:TEXT_ROLES[role],privateKey:createPrivateKey(await readFile(join(f.vault,role+'.pem')))});
 const before=signRecord(makeTextPayload('before',action,{at:'2020-01-01T10:00:00.000Z',observedHash:action.beforeHash,reviewDigest}),await signing('observer'));
 const expired=signRecord(makeTextPayload('approval',action,{issuedAt:'2020-01-01T10:01:00.000Z',expiresAt:'2020-01-01T10:11:00.000Z',beforeDigest:before.digest,reviewDigest}),await signing('principal'));
 await writeFile(join(base,'review.json'),JSON.stringify(before));await writeFile(join(base,'approval.json'),JSON.stringify(expired));
 assert.equal((await f.writer.applyApprovedTextChange(id)).error,'approval_invalid_or_expired');
 assert.equal(await readFile(f.target,'utf8'),'Before\n');
 assert.equal(JSON.parse(await readFile(join(f.root,'ledger','consumed-'+id+'.json'),'utf8')).approvalDigest,expired.digest);
 assert.equal((await (await createBrokerWriter(f.root,f.anchor)).applyApprovedTextChange(id)).error,'approval_consumed_or_unavailable');
});
test('live broker refuses old approvals after authoritative trust changes, even if restored',async t=>{
 const f=await fixture(t);if(!f)return;
 const id=await approved(f);
 const saved=await readFile(f.anchor,'utf8');
 const changed=JSON.parse(saved);changed[TEXT_ROLES.principal]=changed[TEXT_ROLES.agent];
 await writeFile(f.anchor,JSON.stringify(changed));
 assert.equal((await f.writer.applyApprovedTextChange(id)).overall,'NOT_CHECKED');
 assert.equal(await readFile(f.target,'utf8'),'Before\n');
 await writeFile(f.anchor,saved);
 assert.equal((await f.writer.applyApprovedTextChange(id)).overall,'NOT_CHECKED');
});
test('backwards wall-clock between approval validation and execution denies write',async t=>{
 const f=await fixture(t);if(!f)return;
 const id=await approved(f);
 const OriginalDate=globalThis.Date;
 let checked=false;
 globalThis.Date=class extends OriginalDate{
  constructor(...a){super(...(a.length?a:[checked?OriginalDate.now()-3_600_000:OriginalDate.now()]));}
  static now(){checked=true;return OriginalDate.now();}
 };
 try{assert.equal((await f.writer.applyApprovedTextChange(id)).overall,'NOT_CHECKED');}
 finally{globalThis.Date=OriginalDate;}
 assert.equal(await readFile(f.target,'utf8'),'Before\n');
});
test('live broker verify and proposal both fail closed after authoritative trust drift',async t=>{
 const f=await fixture(t);if(!f)return;
 const id=await approved(f);await f.writer.applyApprovedTextChange(id);await observeTextAfter(f.root,id,f.opts);
 assert.equal((await f.writer.verifyTextReceipt(id)).overall,'VERIFIED');
 const saved=await readFile(f.anchor,'utf8'),changed=JSON.parse(saved);changed[TEXT_ROLES.principal]=changed[TEXT_ROLES.agent];
 await writeFile(f.anchor,JSON.stringify(changed));
 assert.equal((await f.writer.verifyTextReceipt(id)).error,'trust_anchor_changed');
 assert.equal((await f.writer.proposeTextChange('README.md','replace','Other\n')).error,'trust_anchor_changed');
 await writeFile(f.anchor,saved);
 assert.equal((await f.writer.verifyTextReceipt(id)).error,'trust_anchor_changed');
});
