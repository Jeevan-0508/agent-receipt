import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,readFile,mkdir,chmod} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {identityFixture} from './helpers/pilot-issuer.mjs';
import {makeTestTLS,tlsRequest} from './helpers/pilot-tls-fixture.mjs';
import {initializeBrokerWorkspace} from '../packages/integrations/text/src/workflow.mjs';
import {initializePilotIdentity,startPilotServer} from '../packages/integrations/pilot/src/service.mjs';
const entry=fileURLToPath(new URL('../packages/integrations/pilot/src/stdio-agent-bridge.mjs',import.meta.url));
async function fixture(t){
 if(process.platform!=='linux'){t.skip('protected Linux pilot');return null;}
 const base=await mkdtemp(join(tmpdir(),'receipt-agent-bridge-'));t.after(()=>rm(base,{force:true,recursive:true}));
 const root=join(base,'run'),vault=join(base,'vault'),identityDir=join(base,'identity');await initializeBrokerWorkspace(root,['README.md'],vault);await initializePilotIdentity(identityDir);
 const target=join(root,'workspace','README.md');await writeFile(target,'Before\n');
 const tls=await makeTestTLS(join(base,'tls')),issuer=await identityFixture(),service=await startPilotServer({root,operatorKeyDir:vault,identityDir,...issuer.options},{transport:'https',tlsCertPath:tls.certPath,tlsKeyPath:tls.keyPath});t.after(()=>service.close());
 const tokenDir=join(base,'client');await mkdir(tokenDir,{mode:0o700});const tokenPath=join(tokenDir,'agent-token'),caPath=join(tokenDir,'ca.pem'),configPath=join(tokenDir,'config.json');const token=await issuer.token('agent');await writeFile(tokenPath,token,{mode:0o600});await writeFile(caPath,tls.ca,{mode:0o600});
 const config={url:service.url,caPath,tokenPath,identity:issuer.options};await writeFile(configPath,JSON.stringify(config),{mode:0o600});
 const call=async(role,route,body)=>tlsRequest(service.url+'/v1/'+route,{ca:tls.ca,headers:{Authorization:'Bearer '+await issuer.token(role)},body});
 return {base,target,tokenPath,caPath,configPath,config,token,issuer,service,call};
}
async function client(f){const c=new Client({name:'bridge-test',version:'1.0.0'}),transport=new StdioClientTransport({command:process.execPath,args:[entry,'--config',f.configPath],stderr:'pipe'});let stderr='';transport.stderr?.on('data',d=>stderr+=d.toString());await c.connect(transport);return {c,stderr:()=>stderr};}
const invoke=async(c,name,args)=>{const r=await c.callTool({name,arguments:args});return {result:JSON.parse(r.content[0].text),isError:r.isError===true};};
test('standalone stdio client only proposes and applies after distinct exact approval; no token or private state output',async t=>{
 const f=await fixture(t);if(!f)return;const {c,stderr}=await client(f);t.after(()=>c.close());
 assert.deepEqual((await c.listTools()).tools.map(x=>x.name).sort(),['apply_approved_text_change','propose_text_change']);
 const p=await invoke(c,'propose_text_change',{filename:'README.md',operation:'replace',text:'Approved bridge\n'});assert.equal(p.isError,false);assert.equal(p.result.body.status,'AWAITING_HUMAN_REVIEW');const proposalId=p.result.body.proposalId;
 assert.equal((await invoke(c,'apply_approved_text_change',{proposalId})).isError,true);assert.equal(await readFile(f.target,'utf8'),'Before\n');
 await f.call('observer','prepare',{proposalId});const v=await f.call('principal','preview',{proposalId});assert.equal(v.body.afterText,'Approved bridge\n');assert.equal((await f.call('principal','approve',{proposalId,reviewDigest:v.body.reviewDigest,challenge:v.body.challenge})).status,200);
 const result=await invoke(c,'apply_approved_text_change',{proposalId});assert.deepEqual(result.result,{status:200,body:{overall:'INDETERMINATE'}});assert.equal(await readFile(f.target,'utf8'),'Approved bridge\n');
 assert.equal((await invoke(c,'apply_approved_text_change',{proposalId})).isError,true);assert.equal((await f.call('observer','observe',{proposalId})).body.overall,'VERIFIED');assert.equal((await f.call('audit','audit',{proposalId})).body.pilotOverall,'VERIFIED');
 assert.equal(JSON.stringify([p,result]).includes(f.token),false);assert.equal(stderr().includes(f.token),false);
});
test('client refuses privileged and expired signed credentials and unprivate credential file before requests',async t=>{
 const f=await fixture(t);if(!f)return;const {createPilotAgentClient}=await import('../packages/integrations/pilot/src/agent-bridge.mjs');
 await writeFile(f.tokenPath,await f.issuer.token('principal'));await assert.rejects(createPilotAgentClient(f.config));
 await writeFile(f.tokenPath,await f.issuer.token('agent',{exp:Math.floor(Date.now()/1000)-1}));await assert.rejects(createPilotAgentClient(f.config));
 await writeFile(f.tokenPath,f.token);await chmod(f.tokenPath,0o644);await assert.rejects(createPilotAgentClient(f.config));
 assert.equal(await readFile(f.target,'utf8'),'Before\n');
});
test('agent client denies malformed/redirect responses, wrong CA, credential drift, and never retries unknown outcomes',async t=>{
 const f=await fixture(t);if(!f)return;const {createPilotAgentClient}=await import('../packages/integrations/pilot/src/agent-bridge.mjs');const https=await import('node:https');
 const tls=await makeTestTLS(join(f.base,'fake-tls'));let requests=0,mode='redirect';
 const server=https.createServer({cert:await readFile(tls.certPath),key:await readFile(tls.keyPath)},(req,res)=>{requests++;req.resume();req.on('end',()=>{if(mode==='redirect'){res.writeHead(307,{Location:f.service.url+'/v1/apply'});res.end();}else if(mode==='drop'){req.socket.destroy();}else{res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({overall:'INDETERMINATE',leakedSecret:f.token}));}});});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>{server.closeAllConnections();server.close();});
 const url='https://127.0.0.1:'+server.address().port,args={proposalId:'00000000-0000-4000-8000-000000000000'};
 const wrong=await createPilotAgentClient({...f.config,url});assert.deepEqual((await wrong.apply(args)).body,{error:'transport_or_response_unavailable',status:'INDETERMINATE'});assert.equal(requests,0);
 const otherCA=join(f.base,'fake-ca');await writeFile(otherCA,tls.ca,{mode:0o600});const good=await createPilotAgentClient({...f.config,url,caPath:otherCA});
 for(const m of ['redirect','malformed','drop']){mode=m;const before=requests,r=await good.apply(args);assert.deepEqual(r.body,{error:'transport_or_response_unavailable',status:'INDETERMINATE'});assert.equal(requests,before+1);assert.equal(JSON.stringify(r).includes(f.token),false);}
 await assert.rejects(createPilotAgentClient({...f.config,url:url+'/v1/apply'}));await assert.rejects(createPilotAgentClient({...f.config,url:'http://127.0.0.1:1234'}));
 const before=requests;assert.equal((await good.propose({filename:'../secret.md',operation:'replace',text:'x'})).body.error,'invalid_arguments');assert.equal(requests,before);
 await chmod(f.tokenPath,0o644);assert.equal((await good.apply(args)).body.error,'credential_or_trust_changed');await chmod(f.tokenPath,0o600);assert.equal((await good.apply(args)).body.error,'credential_or_trust_changed');assert.equal(requests,before);
 assert.equal(await readFile(f.target,'utf8'),'Before\n');
});
