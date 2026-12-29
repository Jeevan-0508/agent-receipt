import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,readFile,access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {probeProtectedIsolation,protectedLaunch} from '../packages/integrations/text/src/protected-launch.mjs';
const exec=promisify(execFile);
const CLI=fileURLToPath(new URL('../cli/text-preview.mjs',import.meta.url));
async function operator(root,command,extra=[]){const r=await exec(process.execPath,[CLI,command,'--run-dir',root,...extra]);return JSON.parse(r.stdout);}
test('rootless confined agent SDK process cannot access operator keys or external writes, but exact human-approved action independently verifies',async t=>{
 const capability=probeProtectedIsolation();
 if(!capability.supported){t.skip(capability.reason);return;}
 const parent=await mkdtemp(join(tmpdir(),'receipt-protected-proof-'));t.after(()=>rm(parent,{recursive:true,force:true}));
 const root=join(parent,'run'),vault=join(parent,'operator-vault');
 await operator(root,'init-protected',['--targets','README.md','--operator-key-dir',vault]);
 await writeFile(join(root,'workspace','README.md'),'Before\n');
 async function confined(stage,id=''){
   const launch=await protectedLaunch(root,{entry:'proof-client',stage,proposalId:id,vaultProbe:vault,trustedKeysPath:join(vault,'trusted-keys.json')});
   const r=await exec(launch.command,launch.args,{timeout:30_000,env:{...process.env,PHASE4A_HOST_SENTINEL:'synthetic-host-env-value'}});
   return JSON.parse(r.stdout);
 }
 const first=await confined('propose');
 assert.equal(first.boundary,'PROTECTED_PROBE_PASSED');assert.equal(first.proposal.status,'AWAITING_HUMAN_REVIEW');
 assert.equal(first.unauthorized.overall,'NOT_CHECKED');assert.equal(await readFile(join(root,'workspace','README.md'),'utf8'),'Before\n');
 await assert.rejects(access(join(vault,'outside-write.txt')));
 const id=first.proposal.proposalId;
 const review=await operator(root,'review',['--proposal-id',id,'--operator-key-dir',vault]);
 await operator(root,'approve',['--proposal-id',id,'--review-digest',review.reviewDigest,'--operator-key-dir',vault]);
 const applied=await confined('apply',id);assert.equal(applied.boundary,'PROTECTED_PROBE_PASSED');assert.equal(applied.result.overall,'INDETERMINATE');
 assert.equal(applied.replay.overall,'NOT_CHECKED');assert.equal(await readFile(join(root,'workspace','README.md'),'utf8'),'After independently approved\n');
 assert.equal((await operator(root,'observe-after',['--proposal-id',id,'--operator-key-dir',vault])).overall,'VERIFIED');
 const final=await confined('verify',id);assert.equal(final.boundary,'PROTECTED_PROBE_PASSED');assert.equal(final.result.overall,'VERIFIED');
});
test('protected launcher refuses missing or substituted authoritative public anchor, legacy run and no unconfined fallback',async t=>{
 const capability=probeProtectedIsolation();if(!capability.supported){t.skip(capability.reason);return;}
 const parent=await mkdtemp(join(tmpdir(),'receipt-anchor-proof-'));t.after(()=>rm(parent,{recursive:true,force:true}));
 const root=join(parent,'run'),vault=join(parent,'vault'),wrongRoot=join(parent,'wrong-run'),wrongVault=join(parent,'wrong-vault'),legacy=join(parent,'legacy');
 await operator(root,'init-protected',['--targets','README.md','--operator-key-dir',vault]);
 await operator(wrongRoot,'init-protected',['--targets','README.md','--operator-key-dir',wrongVault]);
 await operator(legacy,'init',['--targets','README.md']);
 await assert.rejects(protectedLaunch(root));
 await assert.rejects(protectedLaunch(root,{trustedKeysPath:join(wrongVault,'trusted-keys.json')}));
 await assert.rejects(protectedLaunch(legacy,{trustedKeysPath:join(vault,'trusted-keys.json')}));
 // Copying a different public trust map into the agent run does not override the independent anchor.
 await writeFile(join(root,'trusted-keys.json'),await readFile(join(wrongVault,'trusted-keys.json')));
 await assert.rejects(protectedLaunch(root,{trustedKeysPath:join(vault,'trusted-keys.json')}));
});
test('fixed writer-only Linux launcher exposes only text MCP tools in protected mode',async t=>{
 const capability=probeProtectedIsolation();if(!capability.supported){t.skip(capability.reason);return;}
 const parent=await mkdtemp(join(tmpdir(),'receipt-launch-proof-'));t.after(()=>rm(parent,{recursive:true,force:true}));
 const root=join(parent,'run'),vault=join(parent,'vault');
 await operator(root,'init-protected',['--targets','README.md','--operator-key-dir',vault]);
 const {Client}=await import('@modelcontextprotocol/sdk/client/index.js');
 const {StdioClientTransport}=await import('@modelcontextprotocol/sdk/client/stdio.js');
 const launcher=fileURLToPath(new URL('../scripts/protected-text-host.mjs',import.meta.url));
 const client=new Client({name:'writer-only-probe',version:'1.0.0'});t.after(()=>client.close());
 await client.connect(new StdioClientTransport({command:process.execPath,args:[launcher,'--run-dir',root,'--trusted-keys',join(vault,'trusted-keys.json')],stderr:'pipe'}));
 assert.deepEqual((await client.listTools()).tools.map(x=>x.name).sort(),['apply_approved_text_change','propose_text_change']);
 const call=await client.callTool({name:'propose_text_change',arguments:{filename:'README.md',operation:'create',text:'Synthetic\n'}});
 const p=JSON.parse(call.content[0].text);assert.equal(p.status,'AWAITING_HUMAN_REVIEW');
 const rejected=await client.callTool({name:'apply_approved_text_change',arguments:{proposalId:p.proposalId}});
 assert.equal(JSON.parse(rejected.content[0].text).overall,'NOT_CHECKED');
});
