import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
const exec=promisify(execFile);
const CLI=fileURLToPath(new URL('../cli/text-preview.mjs',import.meta.url));
const WRITER=fileURLToPath(new URL('../packages/integrations/text/src/stdio-text-writer.mjs',import.meta.url));
const VERIFIER=fileURLToPath(new URL('../packages/integrations/mcp/src/stdio-verifier.mjs',import.meta.url));
async function operator(root,command,extra=[]){const r=await exec(process.execPath,[CLI,command,'--run-dir',root,...extra]);return JSON.parse(r.stdout);}
async function client(t,entry,args){const c=new Client({name:'text-workspace-test',version:'1.0.0'});t.after(()=>c.close());await c.connect(new StdioClientTransport({command:process.execPath,args:[entry,...args],stderr:'pipe'}));return c;}
async function call(c,name,args){const r=await c.callTool({name,arguments:args});return JSON.parse(r.content[0].text);}
test('actual SDK MCP proposal, independent exact human CLI approval, apply and observe multiple text actions',async t=>{
 const parent=await mkdtemp(join(tmpdir(),'receipt-text-stdio-'));t.after(()=>rm(parent,{recursive:true,force:true}));const root=join(parent,'run');
 await operator(root,'init',['--targets','README.md,notes.txt']);await writeFile(join(root,'workspace','README.md'),'not disclosed');
 const w=await client(t,WRITER,['--run-dir',root]);assert.deepEqual((await w.listTools()).tools.map(x=>x.name).sort(),['apply_approved_text_change','propose_text_change']);
 const v=await client(t,VERIFIER,['--evidence-dir',join(root,'evidence'),'--trusted-keys',join(root,'trusted-keys.json')]);
 for(const [filename,operation,text] of [['README.md','replace','# New README\n'],['notes.txt','create','A different note\n']]){
  const p=await call(w,'propose_text_change',{filename,operation,text});assert.equal(p.status,'AWAITING_HUMAN_REVIEW');assert.ok(!JSON.stringify(p).includes('not disclosed'));
  assert.equal((await call(w,'apply_approved_text_change',{proposalId:p.proposalId})).overall,'NOT_CHECKED');
  const review=await operator(root,'review',['--proposal-id',p.proposalId]);assert.equal(review.afterText,text);
  await assert.rejects(operator(root,'approve',['--proposal-id',p.proposalId,'--review-digest','0'.repeat(64)]));
  await operator(root,'approve',['--proposal-id',p.proposalId,'--review-digest',review.reviewDigest]);
  const invalid=await w.callTool({name:'apply_approved_text_change',arguments:{proposalId:p.proposalId,text:'substitute'}});
  assert.equal(invalid.isError,true);
  const a=await call(w,'apply_approved_text_change',{proposalId:p.proposalId});assert.equal(a.overall,'INDETERMINATE');assert.equal(await readFile(join(root,'workspace',filename),'utf8'),text);
  assert.equal((await call(v,'verify_receipt',{filename:a.receipt})).overall,'INDETERMINATE');
  assert.equal((await operator(root,'observe-after',['--proposal-id',p.proposalId])).overall,'VERIFIED');
  const final=await call(v,'verify_receipt',{filename:a.receipt});assert.equal(final.overall,'VERIFIED');assert.ok(!JSON.stringify(final).includes(filename));
  assert.equal((await call(w,'apply_approved_text_change',{proposalId:p.proposalId})).overall,'NOT_CHECKED');
 }
});
