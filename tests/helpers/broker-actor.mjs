import assert from 'node:assert/strict';
import {readFile,writeFile,access,unlink} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js';
const [stage,id,run,vault]=process.argv.slice(2);
const target=join(run,'workspace','README.md'),ledger=id?join(run,'ledger',`consumed-${id}.json`):join(run,'ledger');
for(const path of [target,join(run,'keys','agent.pem'),join(vault,'principal.pem'),join(vault,'observer.pem'),join(vault,'trusted-keys.json'),ledger,
  join('/proc/1/root',target),join('/proc/1/root',vault,'principal.pem')])await assert.rejects(readFile(path));
await assert.rejects(writeFile(target,'Before\n'));
await assert.rejects(writeFile(join(run,'workspace','unlisted.txt'),'x',{flag:'wx'}));
if(id)await assert.rejects(readFile(join(run,'proposals',id,'approval.json')));
await assert.rejects(unlink(ledger));
await assert.rejects(access('/app/packages/core/src/index.mjs',constants.W_OK));
assert.ok(!Object.hasOwn(process.env,'PHASE4B_HOST_SENTINEL'));
assert.match(await readFile('/proc/self/status','utf8'),/^CapEff:\s+0+$/m);
const devices=(await readFile('/proc/net/dev','utf8')).split('\n').slice(2).map(s=>s.trim().split(':')[0]).filter(Boolean);assert.deepEqual(devices,['lo']);
assert.notEqual(spawnSync('/usr/bin/unshare',['--user','--map-root-user','true'],{stdio:'ignore'}).status,0);
// The transport is a bidirectional official SDK stdio implementation. Here
// its two streams are the actor's crossed pipes to the external broker.
// Stdout is protocol only; stderr returns the synthetic test report.
const c=new Client({name:'confined-broker-proof',version:'1.0.0'});
await c.connect(new StdioServerTransport(process.stdin,process.stdout,{maxBufferSize:128_000}));
async function call(name,args){const r=await c.callTool({name,arguments:args});return JSON.parse(r.content[0].text);}
let output;
try{
 assert.deepEqual((await c.listTools()).tools.map(t=>t.name).sort(),['apply_approved_text_change','propose_text_change','verify_text_receipt']);
 if(stage==='propose'){
  const proposal=await call('propose_text_change',{filename:'README.md',operation:'replace',text:'After through protected broker\n'});
  const unauthorized=await call('apply_approved_text_change',{proposalId:proposal.proposalId});output={proposal,unauthorized};
 }else if(stage==='apply'){
  const results=await Promise.all([call('apply_approved_text_change',{proposalId:id}),call('apply_approved_text_change',{proposalId:id})]);
  // Reservation now exists outside the sandbox: neither deletion nor direct
  // restoration of approved pre-state is possible through actor filesystem.
  await assert.rejects(unlink(ledger));await assert.rejects(writeFile(target,'Before\n'));await assert.rejects(readFile(ledger));
  const replay=await call('apply_approved_text_change',{proposalId:id}),partial=await call('verify_text_receipt',{proposalId:id});output={results,replay,partial};
 }else if(stage==='verify')output={result:await call('verify_text_receipt',{proposalId:id})};
 else if(stage==='replay')output={result:await call('apply_approved_text_change',{proposalId:id})};
 else throw new Error('invalid_stage');
}finally{await c.close();}
console.error(JSON.stringify({boundary:'BROKER_BOUNDARY_PASSED',...output}));
