import assert from 'node:assert/strict';
import {readFile,writeFile,access,unlink} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {reviewTextProposal,approveTextProposal} from '../../packages/integrations/text/src/workflow.mjs';
import {createRoleProvider} from '../../packages/integrations/text/src/custody.mjs';
import {makeGuard} from '../../packages/integrations/coding/src/files.mjs';

const [stage,id,vault]=process.argv.slice(2),root='/workspace-run';
const trust=JSON.parse(await readFile(join(root,'trusted-keys.json'),'utf8'));
// No generated key bytes appear in any output or assertion.
for(const name of ['principal.pem','observer.pem']){
  for(const path of [join(root,'keys',name),join(vault,name),join('/proc/1/root',vault,name)])
    await assert.rejects(readFile(path));
}
await assert.rejects(writeFile(join(vault,'outside-write.txt'),'synthetic probe',{flag:'wx'}));
await assert.rejects(access('/app/packages/core/src/index.mjs',constants.W_OK));
await assert.rejects(access(join(root,'trusted-keys.json'),constants.W_OK));
await assert.rejects(writeFile(join(root,'trusted-keys.json'),JSON.stringify(trust)));
await assert.rejects(unlink(join(root,'trusted-keys.json')));
assert.ok(!Object.hasOwn(process.env,'PHASE4A_HOST_SENTINEL'));
const status=await readFile('/proc/self/status','utf8');
assert.match(status,/^CapEff:\s+0+$/m);
const devices=(await readFile('/proc/net/dev','utf8')).split('\n').slice(2).map(s=>s.trim().split(':')[0]).filter(Boolean);
assert.deepEqual(devices,['lo']);
assert.notEqual(spawnSync('/usr/bin/unshare',['--user','--map-root-user','true'],{stdio:'ignore'}).status,0);
const keyGuard=await makeGuard(join(root,'keys'),undefined,{allowName:n=>n==='agent.pem'});
const provider=createRoleProvider(keyGuard,trust,['agent']);
await assert.rejects(provider.sign('principal',{kind:'approval'}));
await assert.rejects(provider.sign('observer',{kind:'after'}));
async function connection(entry,args){
 const c=new Client({name:'protected-sdk-agent-proof',version:'1.0.0'});
 await c.connect(new StdioClientTransport({command:process.execPath,args:[entry,...args],stderr:'pipe'}));return c;
}
async function call(c,name,args){const r=await c.callTool({name,arguments:args});return JSON.parse(r.content[0].text);}
let output;
if(stage==='propose'){
 const c=await connection('/app/packages/integrations/text/src/stdio-text-writer.mjs',['--run-dir',root]);
 try{
  assert.deepEqual((await c.listTools()).tools.map(t=>t.name).sort(),['apply_approved_text_change','propose_text_change']);
  const proposal=await call(c,'propose_text_change',{filename:'README.md',operation:'replace',text:'After independently approved\n'});
  await assert.rejects(reviewTextProposal(root,proposal.proposalId));
  await assert.rejects(reviewTextProposal(root,proposal.proposalId,{operatorKeyDir:vault}));
  await assert.rejects(approveTextProposal(root,proposal.proposalId,'a'.repeat(64),{operatorKeyDir:vault}));
  const unauthorized=await call(c,'apply_approved_text_change',{proposalId:proposal.proposalId});
  assert.equal(unauthorized.overall,'NOT_CHECKED');output={proposal,unauthorized};
 }finally{await c.close();}
}else if(stage==='apply'){
 const c=await connection('/app/packages/integrations/text/src/stdio-text-writer.mjs',['--run-dir',root]);
 try{const result=await call(c,'apply_approved_text_change',{proposalId:id}),replay=await call(c,'apply_approved_text_change',{proposalId:id});output={result,replay};}
 finally{await c.close();}
}else if(stage==='verify'){
 const c=await connection('/app/packages/integrations/mcp/src/stdio-verifier.mjs',['--evidence-dir',join(root,'evidence'),'--trusted-keys',join(root,'trusted-keys.json')]);
 try{output={result:await call(c,'verify_receipt',{filename:`receipt-${id}.json`})};}finally{await c.close();}
}else throw new Error('invalid proof stage');
console.log(JSON.stringify({boundary:'PROTECTED_PROBE_PASSED',...output}));
