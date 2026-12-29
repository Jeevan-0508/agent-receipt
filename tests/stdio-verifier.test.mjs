import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { buildScenario } from '../packages/core/src/scenarios.mjs';

const entrypoint = fileURLToPath(new URL('../packages/integrations/mcp/src/stdio-verifier.mjs', import.meta.url));

async function setup(t, scenario = 'valid-booking') {
  const root = await mkdtemp(join(tmpdir(), 'receipt-stdio-'));
  t.after(() => rm(root,{recursive:true,force:true}));
  const evidenceDir = join(root,'evidence');
  const trust = join(root,'trusted.json');
  await mkdir(evidenceDir);
  const pkg = buildScenario(scenario);
  await writeFile(trust,JSON.stringify(pkg.keyHints));
  await writeFile(join(evidenceDir,'receipt.json'),JSON.stringify(pkg));
  return {root,evidenceDir,trust,pkg};
}

function transport(f) {
  return new StdioClientTransport({command:process.execPath,args:[entrypoint,'--evidence-dir',f.evidenceDir,'--trusted-keys',f.trust],stderr:'pipe'});
}
async function connect(t,f) {
  const client = new Client({name:'agent-receipt-integration-test',version:'1.0.0'});
  t.after(() => client.close());
  await client.connect(transport(f));
  return client;
}
async function verify(client,filename) {
  const result = await client.callTool({name:'verify_receipt',arguments:{filename}});
  const content = result.content[0];
  assert.equal(content.type,'text');
  return JSON.parse(content.text);
}

test('official SDK stdio client lists and calls bounded read-only verifier', async t => {
  const f = await setup(t);
  const client = await connect(t,f);
  const {tools} = await client.listTools();
  assert.equal(tools.length,1);
  assert.equal(tools[0].name,'verify_receipt');
  assert.equal(tools[0].annotations.readOnlyHint,true);
  assert.equal(tools[0].annotations.openWorldHint,false);
  const r = await verify(client,'receipt.json');
  assert.equal(r.overall,'VERIFIED');
  assert.equal(r.authorization,'VERIFIED');
  assert.equal(r.outcome,'VERIFIED');
  for(const secret of [f.root,'staywell://','room-berlin','did:receipt:','18000']) assert.equal(JSON.stringify(r).includes(secret),false);
  f.pkg.records[1].payload.action.amountCents=19000;
  await writeFile(join(f.evidenceDir,'tampered.json'),JSON.stringify(f.pkg));
  assert.equal((await verify(client,'tampered.json')).overall,'FAILED');
  const attacker = buildScenario('valid-booking');
  await writeFile(join(f.evidenceDir,'untrusted.json'),JSON.stringify(attacker));
  assert.equal((await verify(client,'untrusted.json')).overall,'FAILED');
  for(const name of ['../trusted.json','missing.json']) assert.equal((await verify(client,name)).overall,'NOT_CHECKED');
  f.pkg.manifest.profile='unsupported.profile';
  await writeFile(join(f.evidenceDir,'unsupported.json'),JSON.stringify(f.pkg));
  assert.equal((await verify(client,'unsupported.json')).error,'unsupported_profile');
  const invalid = await client.callTool({name:'verify_receipt',arguments:{filename:'untrusted.json',trustedKeys:attacker.keyHints}});
  assert.equal(invalid.isError,true);
});

test('official SDK stdio client preserves indeterminate results', async t=>{
  const f = await setup(t,'missing-provider-confirmation');
  const client=await connect(t,f);
  const r=await verify(client,'receipt.json');
  assert.equal(r.overall,'INDETERMINATE');
  assert.equal(r.outcome,'INDETERMINATE');
});

test('official SDK stdio client cannot initialize with invalid trust config', async t=>{
  const f=await setup(t);
  await writeFile(f.trust,'{}');
  const client=new Client({name:'agent-receipt-invalid-config-test',version:'1.0.0'});
  t.after(()=> client.close());
  await assert.rejects(client.connect(transport(f)));
});
