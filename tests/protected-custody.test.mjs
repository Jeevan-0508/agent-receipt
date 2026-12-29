import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {initializeProtectedTextWorkspace,createTextWriter,reviewTextProposal,approveTextProposal,observeTextAfter} from '../packages/integrations/text/src/workflow.mjs';
import {verifyTextPackage} from '../packages/core/src/text-profile.mjs';
async function fixture(t){
 const parent=await mkdtemp(join(tmpdir(),'receipt-custody-'));t.after(()=>rm(parent,{recursive:true,force:true}));
 const root=join(parent,'run'),vault=join(parent,'operator-vault');
 await initializeProtectedTextWorkspace(root,['README.md'],vault);
 await writeFile(join(root,'workspace','README.md'),'Before\n');
 return {parent,root,vault,opts:{operatorKeyDir:vault},writer:await createTextWriter(root)};
}
test('protected custody places only agent key in run and operator keys outside private run',async t=>{
 const f=await fixture(t);assert.deepEqual(await readdir(join(f.root,'keys')),['agent.pem']);
 assert.deepEqual((await readdir(f.vault)).sort(),['observer.pem','principal.pem','trusted-keys.json']);
 assert.equal(await readFile(join(f.root,'trusted-keys.json'),'utf8'),await readFile(join(f.vault,'trusted-keys.json'),'utf8'));
 const meta=await readFile(join(f.root,'text-run.json'),'utf8');
 assert.equal(JSON.parse(meta).custody,'external-operator-v1');assert.ok(!meta.includes(f.vault));
});
test('protected operator workflow denies absent/mismatched vault, signs only operator-scoped reviewed action, then verifies separately',async t=>{
 const f=await fixture(t),p=await f.writer.proposeTextChange('README.md','replace','After\n'),id=p.proposalId;
 assert.equal((await f.writer.applyApprovedTextChange(id)).overall,'NOT_CHECKED');
 await assert.rejects(reviewTextProposal(f.root,id));
 const wrongRoot=join(f.parent,'wrong-run'),wrongVault=join(f.parent,'wrong-vault');
 await initializeProtectedTextWorkspace(wrongRoot,['README.md'],wrongVault);
 await assert.rejects(reviewTextProposal(f.root,id,{operatorKeyDir:wrongVault}));
 const r=await reviewTextProposal(f.root,id,f.opts);
 await assert.rejects(approveTextProposal(f.root,id,r.reviewDigest));
 await assert.rejects(approveTextProposal(f.root,id,'a'.repeat(64),f.opts));
 await approveTextProposal(f.root,id,r.reviewDigest,f.opts);
 const applied=await f.writer.applyApprovedTextChange(id);assert.equal(applied.overall,'INDETERMINATE');
 await assert.rejects(observeTextAfter(f.root,id));
 assert.equal((await observeTextAfter(f.root,id,f.opts)).overall,'VERIFIED');
 const trust=JSON.parse(await readFile(join(f.root,'trusted-keys.json'),'utf8')),pkg=JSON.parse(await readFile(join(f.root,'evidence',applied.receipt),'utf8'));
 assert.equal(verifyTextPackage(pkg,{trustedKeys:trust}).overall,'VERIFIED');
});
test('protected initialization refuses same/nested/non-sibling or existing vault',async t=>{
 const parent=await mkdtemp(join(tmpdir(),'receipt-custody-'));t.after(()=>rm(parent,{recursive:true,force:true}));
 const root=join(parent,'run');await assert.rejects(initializeProtectedTextWorkspace(root,['README.md'],root));
 await assert.rejects(initializeProtectedTextWorkspace(root,['README.md'],join(root,'vault')));
 await assert.rejects(initializeProtectedTextWorkspace(root,['README.md'],parent));
});
test('agent key mismatch prevents writer startup before any workspace action',async t=>{
 const f=await fixture(t);await writeFile(join(f.root,'keys','agent.pem'),'not an agent key');
 await assert.rejects(createTextWriter(f.root));assert.equal(await readFile(join(f.root,'workspace','README.md'),'utf8'),'Before\n');
});
