import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import http from 'node:http';
import {identityFixture} from './helpers/pilot-issuer.mjs';
import {initializeBrokerWorkspace} from '../packages/integrations/text/src/workflow.mjs';
import {initializePilotIdentity,startPilotServer} from '../packages/integrations/pilot/src/service.mjs';
async function fixture(t){
 if(process.platform!=='linux'){t.skip('Linux protected broker service');return null;}
 const base=await mkdtemp(join(tmpdir(),'receipt-pilot-'));t.after(()=>rm(base,{recursive:true,force:true}));
 const root=join(base,'run'),vault=join(base,'vault'),identityDir=join(base,'identity');
 await initializeBrokerWorkspace(root,['README.md'],vault);await initializePilotIdentity(identityDir);
 const target=join(root,'workspace','README.md');await writeFile(target,'Before\n');
 const issuer=await identityFixture(),config={root,operatorKeyDir:vault,identityDir,...issuer.options};
 let service=await startPilotServer(config);
 t.after(()=>service.close());
 async function call(role,route,body={},headers={}){
  const res=await fetch(service.url+'/v1/'+route,{method:'POST',headers:{'Content-Type':'application/json',...(role?{Authorization:'Bearer '+await issuer.token(role)}:{}),...headers},body:JSON.stringify(body)});
  return {status:res.status,body:await res.json()};
 }
 return {target,call,config,identityDir,root,issuer,async stop(){await service.close();},async restart(){await service.close();service=await startPilotServer(config);},get url(){return service.url;}};
}
test('real loopback HTTP role-separated exact human approval, observed receipt, redacted audit and restart replay',async t=>{
 const f=await fixture(t);if(!f)return;
 const args={filename:'README.md',operation:'replace',text:'After\n'};
 assert.equal((await f.call(null,'propose',args)).status,401);
 assert.equal((await f.call('principal','propose',args)).status,403);
 assert.equal((await f.call('agent','propose',{...args,filename:'../bad'})).status,409);
 const p=await f.call('agent','propose',args);assert.equal(p.status,200);const proposalId=p.body.proposalId;assert.ok(proposalId);
 assert.equal(await readFile(f.target,'utf8'),'Before\n');
 assert.equal((await f.call('agent','prepare',{proposalId})).status,403);
 assert.equal((await f.call('agent','apply',{proposalId})).status,409);
 assert.equal((await f.call('observer','prepare',{proposalId})).status,200);
 assert.equal((await f.call('audit','preview',{proposalId})).status,403);
 const preview=await f.call('principal','preview',{proposalId});assert.equal(preview.body.beforeText,'Before\n');assert.equal(preview.body.afterText,'After\n');
 assert.equal((await f.call('principal','approve',{proposalId,reviewDigest:'0'.repeat(64),challenge:preview.body.challenge})).status,409);
 const a=await f.call('principal','approve',{proposalId,reviewDigest:preview.body.reviewDigest,challenge:preview.body.challenge});assert.equal(a.status,200);
 await f.restart();
 const applied=await f.call('agent','apply',{proposalId});assert.equal(applied.body.overall,'INDETERMINATE');assert.equal(await readFile(f.target,'utf8'),'After\n');
 assert.equal((await f.call('principal','observe',{proposalId})).status,403);
 assert.equal((await f.call('observer','observe',{proposalId})).body.overall,'VERIFIED');
 const audit=await f.call('audit','audit',{proposalId});assert.equal(audit.status,200);assert.equal(audit.body.overall,'VERIFIED');assert.equal(audit.body.identityAttribution,'VERIFIED');
 assert.equal(JSON.stringify(audit.body).includes('After'),false);assert.equal(JSON.stringify(audit.body).includes('principal-001'),false);
 await f.restart();assert.equal((await f.call('agent','apply',{proposalId})).status,409);
});
test('HTTP fail-closed Origin/cookie/query/host/strict body and token policy',async t=>{
 const f=await fixture(t);if(!f)return;
 const args={filename:'README.md',operation:'replace',text:'After\n'};
 assert.equal((await f.call('agent','propose',args,{Origin:'https://other.invalid'})).status,400);
 assert.equal((await f.call('agent','propose',args,{Cookie:'session=secret'})).status,400);
 const badHost=await new Promise((resolve,reject)=>{
  const req=http.request(f.url+'/v1/propose',{method:'POST',headers:{Host:'other.invalid','Content-Type':'application/json'}},res=>{res.resume();resolve(res.statusCode);});
  req.on('error',reject);req.end(JSON.stringify(args));
 });assert.equal(badHost,400);
 assert.equal((await f.call('agent','propose?token=bad',args)).status,400);
 assert.equal((await f.call('agent','propose',{...args,unknown:'secret'})).status,400);
 assert.equal((await f.call('agent','propose',{...args,text:'x'.repeat(30000)})).status,413);
 assert.equal((await f.call('agent','propose',args,{'Content-Type':'text/plain'})).status,415);
 assert.equal(await readFile(f.target,'utf8'),'Before\n');
});
test('missing approval identity event prevents apply after restart, even with valid signed grant',async t=>{
 const f=await fixture(t);if(!f)return;
 const p=await f.call('agent','propose',{filename:'README.md',operation:'replace',text:'After\n'}),proposalId=p.body.proposalId;
 await f.call('observer','prepare',{proposalId});
 const v=await f.call('principal','preview',{proposalId});
 await f.call('principal','approve',{proposalId,reviewDigest:v.body.reviewDigest,challenge:v.body.challenge});
 await rm(join(f.identityDir,proposalId+'-approve.json'));
 await f.restart();
 assert.equal((await f.call('agent','apply',{proposalId})).status,409);
 assert.equal(await readFile(f.target,'utf8'),'Before\n');
});
test('service rejects stale config after live anchor drift, revoked action, wrong role, tampered identity attribution',async t=>{
 const f=await fixture(t);if(!f)return;
 const p=await f.call('agent','propose',{filename:'README.md',operation:'replace',text:'After\n'}),proposalId=p.body.proposalId;
 await f.call('observer','prepare',{proposalId});const v=await f.call('principal','preview',{proposalId});
 const a=await f.call('principal','approve',{proposalId,reviewDigest:v.body.reviewDigest,challenge:v.body.challenge});
 assert.equal((await f.call('agent','revoke',{proposalId,approvalDigest:a.body.approvalDigest})).status,403);
 assert.equal((await f.call('principal','revoke',{proposalId,approvalDigest:a.body.approvalDigest})).status,200);
 await f.restart();assert.equal((await f.call('agent','apply',{proposalId})).status,409);
 const anchor=join(f.config.operatorKeyDir,'trusted-keys.json'),saved=JSON.parse(await readFile(anchor,'utf8')),keys=Object.keys(saved);
 await writeFile(anchor,JSON.stringify({...saved,[keys[0]]:saved[keys[1]]}));
 assert.equal((await f.call('agent','propose',{filename:'README.md',operation:'replace',text:'Other\n'})).status,409);
 await writeFile(anchor,JSON.stringify(saved));
 assert.equal((await f.call('agent','propose',{filename:'README.md',operation:'replace',text:'Other\n'})).status,409);
 assert.equal(await readFile(f.target,'utf8'),'Before\n');
});
test('tampered signed approval attribution and cross-identity config substitution deny actual apply',async t=>{
 const f=await fixture(t);if(!f)return;
 const p=await f.call('agent','propose',{filename:'README.md',operation:'replace',text:'After\n'}),proposalId=p.body.proposalId;
 await f.call('observer','prepare',{proposalId});const v=await f.call('principal','preview',{proposalId});
 await f.call('principal','approve',{proposalId,reviewDigest:v.body.reviewDigest,challenge:v.body.challenge});
 const event=join(f.identityDir,proposalId+'-approve.json'),record=JSON.parse(await readFile(event,'utf8'));
 record.payload.subjectRef='0'.repeat(64);await writeFile(event,JSON.stringify(record));
 assert.equal((await f.call('agent','apply',{proposalId})).status,409);
 assert.equal(await readFile(f.target,'utf8'),'Before\n');
});
test('two authenticated concurrent apply attempts allow at most one protected action',async t=>{
 const f=await fixture(t);if(!f)return;
 const p=await f.call('agent','propose',{filename:'README.md',operation:'replace',text:'After\n'}),proposalId=p.body.proposalId;
 await f.call('observer','prepare',{proposalId});const v=await f.call('principal','preview',{proposalId});
 await f.call('principal','approve',{proposalId,reviewDigest:v.body.reviewDigest,challenge:v.body.challenge});
 const results=await Promise.all([f.call('agent','apply',{proposalId}),f.call('agent','apply',{proposalId})]);
 assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);assert.equal(await readFile(f.target,'utf8'),'After\n');
});
test('audit separates deterministic verified receipt from missing service identity attribution',async t=>{
 const f=await fixture(t);if(!f)return;
 const p=await f.call('agent','propose',{filename:'README.md',operation:'replace',text:'After\n'}),proposalId=p.body.proposalId;
 await f.call('observer','prepare',{proposalId});const v=await f.call('principal','preview',{proposalId});
 await f.call('principal','approve',{proposalId,reviewDigest:v.body.reviewDigest,challenge:v.body.challenge});
 await f.call('agent','apply',{proposalId});await f.call('observer','observe',{proposalId});
 await rm(join(f.identityDir,proposalId+'-observe.json'));
 const r=await f.call('audit','audit',{proposalId});
 assert.equal(r.status,200);assert.equal(r.body.overall,'VERIFIED');assert.equal(r.body.identityAttribution,'NOT_CHECKED');assert.equal(r.body.pilotOverall,'INDETERMINATE');
});
test('explicit config CLI starts loopback-only process; no token or private content in service output',async t=>{
 const f=await fixture(t);if(!f)return;
 const {spawn}=await import('node:child_process'),{fileURLToPath}=await import('node:url');
 const cli=fileURLToPath(new URL('../cli/pilot-service.mjs',import.meta.url));
 const configPath=join(f.root,'pilot-test-config.json');
 await writeFile(configPath,JSON.stringify({...f.config,port:0,transport:'http-dev'}));
 const child=spawn(process.execPath,[cli,'serve','--config',configPath],{stdio:['ignore','pipe','pipe']});
 t.after(()=>child.kill());
 let output='';
 const url=await new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>reject(new Error('pilot CLI startup timeout')),5000);
  child.stdout.on('data',c=>{output+=c;const match=output.match(/http:\/\/127\.0\.0\.1:\d+/);if(match){clearTimeout(timer);resolve(match[0]);}});
  child.stderr.on('data',c=>{output+=c;});child.once('exit',code=>{clearTimeout(timer);reject(new Error('CLI exited '+code));});
 });
 const token=await f.issuer.token('agent');
 const res=await fetch(url+'/v1/propose',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({filename:'README.md',operation:'replace',text:'After\n'})});
 assert.equal(res.status,200);assert.equal(output.includes(token),false);assert.equal(output.includes('After'),false);
});
test('principal cannot approve observer digest without own preview challenge; exact nonce once only',async t=>{
 const f=await fixture(t);if(!f)return;
 const p=await f.call('agent','propose',{filename:'README.md',operation:'replace',text:'After\n'}),proposalId=p.body.proposalId;
 const prepared=await f.call('observer','prepare',{proposalId});
 assert.equal((await f.call('principal','approve',{proposalId,reviewDigest:prepared.body.reviewDigest,challenge:'0'.repeat(48)})).status,409);
 const v=await f.call('principal','preview',{proposalId});
 assert.equal((await f.call('principal','approve',{proposalId,reviewDigest:v.body.reviewDigest,challenge:'0'.repeat(48)})).status,409);
 assert.equal((await f.call('principal','approve',{proposalId,reviewDigest:v.body.reviewDigest,challenge:v.body.challenge})).status,200);
 assert.equal((await f.call('principal','approve',{proposalId,reviewDigest:v.body.reviewDigest,challenge:v.body.challenge})).status,409);
});
test('pre-existing malformed final apply attribution slot denies target write before consumption',async t=>{
 const f=await fixture(t);if(!f)return;
 const p=await f.call('agent','propose',{filename:'README.md',operation:'replace',text:'After\n'}),proposalId=p.body.proposalId;
 await f.call('observer','prepare',{proposalId});const v=await f.call('principal','preview',{proposalId});
 await f.call('principal','approve',{proposalId,reviewDigest:v.body.reviewDigest,challenge:v.body.challenge});
 await writeFile(join(f.identityDir,proposalId+'-apply.json'),'malformed');
 const result=await f.call('agent','apply',{proposalId});
 assert.equal(result.status,409);assert.equal(result.body.error,'operation_denied');
 assert.equal(await readFile(f.target,'utf8'),'Before\n');
});
test('actual service process exit after broker apply leaves attempt, missing final attribution and explicit reconciliation on retry',async t=>{
 const f=await fixture(t);if(!f)return;
 const p=await f.call('agent','propose',{filename:'README.md',operation:'replace',text:'After\n'}),proposalId=p.body.proposalId;
 await f.call('observer','prepare',{proposalId});const v=await f.call('principal','preview',{proposalId});
 assert.equal((await f.call('principal','approve',{proposalId,reviewDigest:v.body.reviewDigest,challenge:v.body.challenge})).status,200);
 await f.stop();
 const {spawn}=await import('node:child_process'),{fileURLToPath}=await import('node:url');
 const helper=fileURLToPath(new URL('./helpers/pilot-action-exit.mjs',import.meta.url)),configPath=join(f.root,'pilot-exit-config.json');
 await writeFile(configPath,JSON.stringify(f.config));
 const child=spawn(process.execPath,[helper,configPath],{stdio:['ignore','pipe','pipe']});
 t.after(()=>child.kill());
 const exit=new Promise(resolve=>child.once('exit',resolve));
 const url=await new Promise((resolve,reject)=>{let buf='';const timer=setTimeout(()=>reject(new Error('startup timeout')),5000);child.stdout.on('data',d=>{buf+=d;const match=buf.match(/http:\/\/127\.0\.0\.1:\d+/);if(match){clearTimeout(timer);resolve(match[0]);}});child.once('exit',()=>reject(new Error('premature exit')));});
 await assert.rejects(fetch(url+'/v1/apply',{method:'POST',headers:{Authorization:'Bearer '+await f.issuer.token('agent'),'Content-Type':'application/json'},body:JSON.stringify({proposalId})}));
 assert.equal(await exit,79);assert.equal(await readFile(f.target,'utf8'),'After\n');
 assert.ok(await readFile(join(f.identityDir,proposalId+'-apply-attempt.json'),'utf8'));
 await assert.rejects(readFile(join(f.identityDir,proposalId+'-apply.json')));
 await f.restart();
 const retry=await f.call('agent','apply',{proposalId});assert.equal(retry.status,409);assert.equal(retry.body.error,'reconcile_required');
 assert.equal((await f.call('observer','observe',{proposalId})).status,409);
 const audit=await f.call('audit','audit',{proposalId});assert.equal(audit.body.pilotOverall,'INDETERMINATE');assert.equal(audit.body.identityAttribution,'NOT_CHECKED');
});
test('expired principal preview challenge denies approval even with fresh access token',async t=>{
 const f=await fixture(t);if(!f)return;
 const p=await f.call('agent','propose',{filename:'README.md',operation:'replace',text:'After\n'}),proposalId=p.body.proposalId;
 await f.call('observer','prepare',{proposalId});const v=await f.call('principal','preview',{proposalId});
 const real=Date.now,base=real();
 try{
  Date.now=()=>base+121000;
  assert.equal((await f.call('principal','approve',{proposalId,reviewDigest:v.body.reviewDigest,challenge:v.body.challenge})).status,409);
 }finally{Date.now=real;}
 assert.equal(await readFile(f.target,'utf8'),'Before\n');
});
