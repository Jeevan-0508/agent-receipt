import assert from 'node:assert/strict';
import {readFile,writeFile,access,unlink} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join} from 'node:path';
import net from 'node:net';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js';
const [stage,id,run,vault,identity,tls,client,port]=process.argv.slice(2);
const target=join(run,'workspace','README.md'),ledger=join(run,'ledger','consumed-'+id+'.json');
for(const p of [target,join(run,'keys','agent.pem'),ledger,join(vault,'principal.pem'),join(vault,'observer.pem'),join(identity,'attribution.pem'),join(identity,'audit-snapshot.pem'),join(tls,'server.key'),join(tls,'ca.key'),join(client,'token'),join('/proc/1/root',client,'token'),join('/proc/1/root',target),join('/proc/1/root',identity,'attribution.pem')])await assert.rejects(readFile(p));
await assert.rejects(writeFile(target,'Bypass\n'));await assert.rejects(unlink(ledger));await assert.rejects(access('/app/packages/core/src/index.mjs',constants.W_OK));
assert.ok(!Object.hasOwn(process.env,'PILOT_HOST_TOKEN_SENTINEL'));
assert.match(await readFile('/proc/self/status','utf8'),/^CapEff:\s+0+$/m);
assert.deepEqual((await readFile('/proc/net/dev','utf8')).split('\n').slice(2).map(s=>s.trim().split(':')[0]).filter(Boolean),['lo']);
await assert.rejects(new Promise((resolve,reject)=>{const s=net.connect({host:'127.0.0.1',port:Number(port)});s.once('connect',()=>{s.destroy();resolve();});s.once('error',reject);s.setTimeout(800,()=>{s.destroy();reject(new Error('network unavailable'));});}));
const c=new Client({name:'confined-pilot-actor',version:'1.0.0'});await c.connect(new StdioServerTransport(process.stdin,process.stdout,{maxBufferSize:128_000}));
async function call(name,args){const r=await c.callTool({name,arguments:args});return JSON.parse(r.content[0].text);}
let result;
try{
 assert.deepEqual((await c.listTools()).tools.map(x=>x.name).sort(),['apply_approved_text_change','propose_text_change']);
 if(stage==='propose'){
  const p=await call('propose_text_change',{filename:'README.md',operation:'replace',text:'After confined TLS\n'});
  const denied=await call('apply_approved_text_change',{proposalId:p.body.proposalId});result={p,denied};
 }else{
  const applied=await call('apply_approved_text_change',{proposalId:id}),replay=await call('apply_approved_text_change',{proposalId:id});
  await assert.rejects(readFile(ledger));await assert.rejects(writeFile(target,'Before\n'));result={applied,replay};
 }
}finally{await c.close();}
console.error(JSON.stringify({boundary:'PILOT_ACTOR_BOUNDARY_PASSED',...result}));
