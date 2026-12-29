import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { BEFORE, AFTER } from '../packages/core/src/coding-profile.mjs';
const exec=promisify(execFile);
const CLI=fileURLToPath(new URL('../cli/coding-preview.mjs',import.meta.url));
const WRITER=fileURLToPath(new URL('../packages/integrations/coding/src/stdio-writer.mjs',import.meta.url));
const VERIFIER=fileURLToPath(new URL('../packages/integrations/mcp/src/stdio-verifier.mjs',import.meta.url));
async function operator(root,command,extra=[]){
  const r=await exec(process.execPath,[CLI,command,'--run-dir',root,...extra]);return JSON.parse(r.stdout);
}
async function fixture(t){
  const parent=await mkdtemp(join(tmpdir(),'coding-mcp-'));t.after(()=>rm(parent,{recursive:true,force:true}));
  const root=join(parent,'run'),meta=await operator(root,'init');
  await operator(root,'observe-before');await operator(root,'approve',['--approval-id',meta.approvalId]);
  return {root,meta,readme:join(root,'workspace','README.md'),evidence:join(root,'evidence'),trust:join(root,'trusted-keys.json')};
}
async function client(t,entry,args){
  const c=new Client({name:'coding-preview-test',version:'1.0.0'});
  t.after(()=>c.close());await c.connect(new StdioClientTransport({command:process.execPath,args:[entry,...args],stderr:'pipe'}));return c;
}
async function call(c,name,args){
  const r=await c.callTool({name,arguments:args});return JSON.parse(r.content[0].text);
}
test('real MCP writer executes one approved synthetic change; separately run observer completes read-only verifier outcome',async t=>{
  const f=await fixture(t);
  const a=await client(t,WRITER,['--run-dir',f.root]);
  const b=await client(t,WRITER,['--run-dir',f.root]);
  const tools=await a.listTools();assert.deepEqual(tools.tools.map(t=>t.name),['apply_approved_demo_change']);
  assert.equal(tools.tools[0].annotations.readOnlyHint,false);
  const bad=await a.callTool({name:'apply_approved_demo_change',arguments:{approvalId:f.meta.approvalId,path:'../sentinel',text:'arbitrary'}});
  assert.equal(bad.isError,true);assert.equal(await readFile(f.readme,'utf8'),BEFORE);
  const results=await Promise.all([call(a,'apply_approved_demo_change',{approvalId:f.meta.approvalId}),call(b,'apply_approved_demo_change',{approvalId:f.meta.approvalId})]);
  assert.equal(results.filter(r=>r.receipt==='receipt.json'&&r.overall==='INDETERMINATE').length,1);
  assert.equal(results.filter(r=>r.overall==='NOT_CHECKED').length,1);
  assert.equal(await readFile(f.readme,'utf8'),AFTER);
  await a.close();await b.close();
  const c=await client(t,WRITER,['--run-dir',f.root]);assert.equal((await call(c,'apply_approved_demo_change',{approvalId:f.meta.approvalId})).overall,'NOT_CHECKED');
  const v=await client(t,VERIFIER,['--evidence-dir',f.evidence,'--trusted-keys',f.trust]);
  assert.deepEqual((await v.listTools()).tools.map(t=>t.name),['verify_receipt']);
  const partial=await call(v,'verify_receipt',{filename:'receipt.json'});
  assert.equal(partial.overall,'INDETERMINATE');assert.equal(partial.outcome,'INDETERMINATE');assert.equal(partial.authorization,'VERIFIED');
  assert.equal((await operator(f.root,'observe-after')).overall,'VERIFIED');
  const final=await call(v,'verify_receipt',{filename:'receipt.json'});
  assert.equal(final.overall,'VERIFIED');assert.equal(final.outcome,'VERIFIED');
  const output=JSON.stringify(final);for(const secret of [f.root,'PRIVATE KEY','Status: approved',f.meta.approvalId])assert.equal(output.includes(secret),false);
  const tampered=JSON.parse(await readFile(join(f.evidence,'receipt.json'),'utf8'));
  tampered.records[2].payload.observedHash='a'.repeat(64);await writeFile(join(f.evidence,'tampered.json'),JSON.stringify(tampered));
  assert.equal((await call(v,'verify_receipt',{filename:'tampered.json'})).overall,'FAILED');
});
test('writer rejects absent run configuration and operator CLI rejects unrecognized arguments',async t=>{
  const f=await fixture(t);
  await assert.rejects(client(t,WRITER,['--run-dir',join(f.root,'unknown')]));
  await assert.rejects(exec(process.execPath,[CLI,'approve','--run-dir',f.root,'--approval-id',f.meta.approvalId,'--text','evil']));
});
