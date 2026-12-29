import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,readFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {initializeBrokerWorkspace} from '../packages/integrations/text/src/workflow.mjs';
import {initializePilotIdentity,startPilotServer} from '../packages/integrations/pilot/src/service.mjs';
import {identityFixture} from './helpers/pilot-issuer.mjs';
import {makeTestTLS,tlsRequest} from './helpers/pilot-tls-fixture.mjs';
export async function tlsFixture(t,{wrongName=false,rateLimit,snapshot=false}={}){
 if(process.platform!=='linux'||spawnSync('/usr/bin/openssl',['version'],{stdio:'ignore'}).status!==0){t.skip('Linux OpenSSL TLS fixture unavailable');return null;}
 const base=await mkdtemp(join(tmpdir(),'receipt-pilot-tls-'));t.after(()=>rm(base,{recursive:true,force:true}));
 const root=join(base,'run'),vault=join(base,'vault'),identityDir=join(base,'identity');
 await initializeBrokerWorkspace(root,['README.md'],vault);await initializePilotIdentity(identityDir);
 const target=join(root,'workspace','README.md');await writeFile(target,'Before\n');
 const tls=await makeTestTLS(join(base,'tls'),{wrongName}),issuer=await identityFixture();
 const config={root,operatorKeyDir:vault,identityDir,...issuer.options};
 if(snapshot){await mkdir(join(base,'audit-anchor'),{mode:0o700});config.auditAnchorPath=join(base,'audit-anchor','public.json');await (await import('../packages/integrations/pilot/src/snapshot-key.mjs')).initializePilotAuditKey(config);}
 const service=await startPilotServer(config,{transport:'https',tlsCertPath:tls.certPath,tlsKeyPath:tls.keyPath,rateLimit});
 t.after(()=>service.close());
 async function call(role,route,body={}){
  return tlsRequest(service.url+'/v1/'+route,{ca:tls.ca,headers:role?{Authorization:'Bearer '+await issuer.token(role)}:{},body});
 }
 return {base,root,vault,identityDir,target,tls,issuer,config,service,call};
}
test('real pinned-CA and IP SAN TLS service validates client identity and distinct roles; untrusted cert denied',async t=>{
 const f=await tlsFixture(t);if(!f)return;
 assert.match(f.service.url,/^https:\/\/127\.0\.0\.1:/);
 await assert.rejects(tlsRequest(f.service.url+'/healthz',{method:'GET'}));
 const health=await tlsRequest(f.service.url+'/healthz',{method:'GET',ca:f.tls.ca});assert.deepEqual(health,{status:200,body:{status:'alive',transport:'https'}});
 assert.equal((await f.call(null,'propose',{})).status,401);
 const p=await f.call('agent','propose',{filename:'README.md',operation:'replace',text:'After TLS\n'});assert.equal(p.status,200);
 const proposalId=p.body.proposalId;assert.equal((await f.call('agent','apply',{proposalId})).status,409);
 await f.call('observer','prepare',{proposalId});
 assert.equal((await f.call('agent','preview',{proposalId})).status,403);
 const v=await f.call('principal','preview',{proposalId});assert.equal(v.body.afterText,'After TLS\n');
 await f.call('principal','approve',{proposalId,reviewDigest:v.body.reviewDigest,challenge:v.body.challenge});
 assert.equal((await f.call('agent','apply',{proposalId})).body.overall,'INDETERMINATE');
 assert.equal((await f.call('observer','observe',{proposalId})).body.overall,'VERIFIED');
 assert.equal((await f.call('audit','audit',{proposalId})).body.pilotOverall,'VERIFIED');
 assert.equal(await readFile(f.target,'utf8'),'After TLS\n');
});
test('wrong SAN certificate signed by trusted CA is rejected; invalid key mode never opens HTTP fallback',async t=>{
 const f=await tlsFixture(t,{wrongName:true});if(!f)return;
 await assert.rejects(tlsRequest(f.service.url+'/healthz',{method:'GET',ca:f.tls.ca}),e=>e.code==='ERR_TLS_CERT_ALTNAME_INVALID');
 await assert.rejects(startPilotServer(f.config,{transport:'https',tlsCertPath:f.tls.certPath,tlsKeyPath:join(f.base,'missing')}));
});
test('bounded per-role request rate fails closed without mutation',async t=>{
 const f=await tlsFixture(t,{rateLimit:{global:10,subject:2}});if(!f)return;
 for(let i=0;i<2;i++)assert.equal((await f.call('agent','apply',{proposalId:'00000000-0000-4000-8000-000000000000'})).status,409);
 assert.equal((await f.call('agent','propose',{filename:'README.md',operation:'replace',text:'After\n'})).status,429);
 assert.equal(await readFile(f.target,'utf8'),'Before\n');
});
test('partial-header connections time out, subsequent authenticated service request works; metrics audit-only',async t=>{
 const f=await tlsFixture(t);if(!f)return;
 const {connect}=await import('node:tls'),port=Number(new URL(f.service.url).port);
 const sockets=[];
 t.after(()=>sockets.forEach(s=>s.destroy()));
 const closed=await Promise.all(Array.from({length:16},()=>new Promise((resolve,reject)=>{
  const socket=connect({host:'127.0.0.1',port,ca:f.tls.ca,rejectUnauthorized:true},()=>{
   socket.write('POST /v1/propose HTTP/1.1\r\nHost: 127.0.0.1:'+port+'\r\n');
   resolve(new Promise(done=>socket.once('close',done)));
  });sockets.push(socket);socket.on('error',reject);
 })));
 assert.equal(closed.length,16);
 assert.equal((await f.call('agent','availability',{})).status,403);
 const result=await f.call('audit','availability',{});assert.equal(result.status,200);assert.ok(result.body.headerDeadline>=16);
 assert.equal(await readFile(f.target,'utf8'),'Before\n');
});
test('actual confined SDK actor reaches only authenticated agent-role HTTPS service through fixed crossed MCP bridge',async t=>{
 const {probeProtectedIsolation,pilotActorLaunch}=await import('../packages/integrations/text/src/protected-launch.mjs');
 const capability=probeProtectedIsolation();if(!capability.supported){t.skip(capability.reason);return;}
 const f=await tlsFixture(t,{snapshot:true});if(!f)return;
 const {spawn}=await import('node:child_process'),{StdioServerTransport}=await import('@modelcontextprotocol/sdk/server/stdio.js'),{createPilotAgentBridge}=await import('../packages/integrations/pilot/src/agent-bridge.mjs');
 const clientDir=join(f.base,'native-client');await mkdir(clientDir,{mode:0o700});const tokenPath=join(clientDir,'token'),caPath=join(clientDir,'ca.pem');await writeFile(tokenPath,await f.issuer.token('agent'),{mode:0o600});await writeFile(caPath,f.tls.ca,{mode:0o600});
 const clientConfig={url:f.service.url,tokenPath,caPath,identity:f.issuer.options};
 async function pair(stage,proposalId=''){
  const launch=await pilotActorLaunch({stage,proposalId,runProbe:f.root,vaultProbe:f.vault,identityProbe:f.identityDir,tlsProbe:join(f.base,'tls'),clientProbe:clientDir,port:Number(new URL(f.service.url).port)});
  const child=spawn(launch.command,launch.args,{stdio:['pipe','pipe','pipe'],env:{...process.env,PILOT_HOST_TOKEN_SENTINEL:'synthetic-host-environment'}});
  const done=new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',code=>resolve(code));});
  let report='';child.stderr.on('data',d=>report+=d.toString());child.stdin.on('error',()=>{});
  const bridge=await createPilotAgentBridge(clientConfig);
  // No generic URL, request, token or transport access; only two defined methods.
  await bridge.connect(new StdioServerTransport(child.stdout,child.stdin,{maxBufferSize:128_000}));
  let timer;
  try{
   const code=await Promise.race([done,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('actor deadline')),15000);})]);
   assert.equal(code,0,report.slice(0,1000));return JSON.parse(report);
  }finally{clearTimeout(timer);await bridge.close();child.kill();}
 }
 const first=await pair('propose');assert.equal(first.boundary,'PILOT_ACTOR_BOUNDARY_PASSED');assert.equal(first.denied.status,409);
 assert.equal(await readFile(f.target,'utf8'),'Before\n');
 const proposalId=first.p.body.proposalId;
 await f.call('observer','prepare',{proposalId});const v=await f.call('principal','preview',{proposalId});
 assert.equal(v.body.afterText,'After confined TLS\n');await f.call('principal','approve',{proposalId,reviewDigest:v.body.reviewDigest,challenge:v.body.challenge});
 const applied=await pair('apply',proposalId);assert.equal(applied.applied.body.overall,'INDETERMINATE');assert.equal(applied.replay.status,409);
 assert.equal(await readFile(f.target,'utf8'),'After confined TLS\n');
 assert.equal((await f.call('observer','observe',{proposalId})).body.overall,'VERIFIED');
 assert.equal((await f.call('audit','audit',{proposalId})).body.pilotOverall,'VERIFIED');
 const signed=await f.call('audit','audit-snapshot',{proposalIds:[proposalId]});
 const {verifySignedSnapshot}=await import('../packages/integrations/audit/src/snapshot-verify.mjs');
 assert.equal((await verifySignedSnapshot(JSON.stringify(signed.body),await readFile(f.config.auditAnchorPath,'utf8'))).payload.rows[0].pilotOverall,'VERIFIED');

});
test('explicit TLS CLI config listens HTTPS only and redacted health succeeds with CA',async t=>{
 const f=await tlsFixture(t);if(!f)return;
 const {spawn}=await import('node:child_process'),{fileURLToPath}=await import('node:url');
 const path=join(f.base,'tls-service.json');await writeFile(path,JSON.stringify({...f.config,port:0,transport:'https',tlsCertPath:f.tls.certPath,tlsKeyPath:f.tls.keyPath}));
 const child=spawn(process.execPath,[fileURLToPath(new URL('../cli/pilot-service.mjs',import.meta.url)),'serve','--config',path],{stdio:['ignore','pipe','pipe']});
 t.after(()=>child.kill());
 let output='';
 const url=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('CLI startup timeout')),5000);child.stdout.on('data',d=>{output+=d;const m=output.match(/https:\/\/127\.0\.0\.1:\d+/);if(m){clearTimeout(timer);resolve(m[0]);}});child.stderr.on('data',d=>output+=d);child.once('exit',()=>reject(new Error('CLI exited')));});
 assert.equal((await tlsRequest(url+'/healthz',{method:'GET',ca:f.tls.ca})).body.transport,'https');
 assert.equal(output.includes('PRIVATE KEY'),false);
});
test('insecure TLS key file permissions and inconsistent transport fail closed before listener',async t=>{
 const f=await tlsFixture(t);if(!f)return;
 const {chmod}=await import('node:fs/promises');
 await chmod(f.tls.keyPath,0o644);
 await assert.rejects(startPilotServer(f.config,{transport:'https',tlsCertPath:f.tls.certPath,tlsKeyPath:f.tls.keyPath}));
 await assert.rejects(startPilotServer(f.config,{transport:'http-dev',tlsCertPath:f.tls.certPath,tlsKeyPath:f.tls.keyPath}));
});
test('actual TLS service signs dedicated redacted snapshot for audit role only, offline CLI verifies pinned separate anchor',async t=>{
 const f=await tlsFixture(t,{snapshot:true});if(!f)return;
 const p=await f.call('agent','propose',{filename:'README.md',operation:'replace',text:'Snapshot secret text\n'}),proposalId=p.body.proposalId;
 await f.call('observer','prepare',{proposalId});const v=await f.call('principal','preview',{proposalId});
 await f.call('principal','approve',{proposalId,reviewDigest:v.body.reviewDigest,challenge:v.body.challenge});
 await f.call('agent','apply',{proposalId});await f.call('observer','observe',{proposalId});
 assert.equal((await f.call('agent','audit-snapshot',{proposalIds:[proposalId]})).status,403);
 assert.equal((await f.call('audit','audit-snapshot',{proposalIds:[proposalId],payload:'arbitrary'})).status,400);
 const signed=await f.call('audit','audit-snapshot',{proposalIds:[proposalId,proposalId]});assert.equal(signed.status,200);
 const snapshot=JSON.stringify(signed.body),anchor=await readFile(f.config.auditAnchorPath,'utf8');
 for(const hidden of ['Snapshot secret text',proposalId,'principal-001','PRIVATE KEY','publicKey',f.root,f.vault])assert.equal(snapshot.includes(hidden),false);
 const {verifySignedSnapshot}=await import('../packages/integrations/audit/src/snapshot-verify.mjs');
 const checked=await verifySignedSnapshot(snapshot,anchor);
 assert.equal(checked.authenticated,true);assert.equal(checked.payload.rows.length,2);
 for(const row of checked.payload.rows){assert.equal(row.pilotOverall,'VERIFIED');assert.equal(row.duplicate,true);assert.equal(row.ledger,'VERIFIED');assert.equal(row.identityAttribution,'VERIFIED');assert.match(row.receiptRef,/^[a-f0-9]{64}$/);}
 const path=join(f.base,'snapshot.json');await writeFile(path,snapshot);
 const {execFile}=await import('node:child_process'),{promisify}=await import('node:util'),{fileURLToPath}=await import('node:url');
 const cmd=fileURLToPath(new URL('../cli/verify-audit-snapshot.mjs',import.meta.url));
 const result=await promisify(execFile)(process.execPath,[cmd,'--snapshot',path,'--trusted-anchor',f.config.auditAnchorPath]);
 assert.equal(JSON.parse(result.stdout).authenticated,true);
 const tampered=JSON.parse(snapshot);tampered.payload.rows[0].receiptRef='0'.repeat(64);await writeFile(path,JSON.stringify(tampered));
 await assert.rejects(promisify(execFile)(process.execPath,[cmd,'--snapshot',path,'--trusted-anchor',f.config.auditAnchorPath]));
 await rm(join(f.identityDir,proposalId+'-observe.json'));
 const missing=await f.call('audit','audit-snapshot',{proposalIds:[proposalId]});
 const unverified=(await verifySignedSnapshot(JSON.stringify(missing.body),anchor)).payload.rows[0];
 assert.equal(unverified.overall,'VERIFIED');assert.equal(unverified.identityAttribution,'NOT_CHECKED');assert.equal(unverified.pilotOverall,'INDETERMINATE');
 const {generateSigner}=await import('../packages/core/src/index.mjs');
 const changed=JSON.parse(anchor);changed.publicKey=generateSigner('other').publicKey;
 await writeFile(f.config.auditAnchorPath,JSON.stringify(changed));
 assert.equal((await f.call('audit','audit-snapshot',{proposalIds:[proposalId]})).status,409);
 await writeFile(f.config.auditAnchorPath,anchor);
 assert.equal((await f.call('audit','audit-snapshot',{proposalIds:[proposalId]})).status,409);
});
test('audit snapshot startup rejects substituting principal key for dedicated audit signing key',async t=>{
 const f=await tlsFixture(t,{snapshot:true});if(!f)return;
 const anchor=JSON.parse(await readFile(f.config.auditAnchorPath,'utf8')),trust=JSON.parse(await readFile(join(f.vault,'trusted-keys.json'),'utf8'));
 anchor.publicKey=trust['text-workspace-principal'];
 await writeFile(join(f.identityDir,'audit-snapshot.pem'),await readFile(join(f.vault,'principal.pem')));
 await writeFile(f.config.auditAnchorPath,JSON.stringify(anchor));
 await assert.rejects(startPilotServer(f.config,{transport:'https',tlsCertPath:f.tls.certPath,tlsKeyPath:f.tls.keyPath}));
});
test('actual signed TLS history recovery provisions entirely fresh service; exact old consumed proposal cannot replay',async t=>{
 const f=await tlsFixture(t,{snapshot:true});if(!f)return;
 const p=await f.call('agent','propose',{filename:'README.md',operation:'replace',text:'After recovery proof\n'}),proposalId=p.body.proposalId;
 await f.call('observer','prepare',{proposalId});const v=await f.call('principal','preview',{proposalId});
 await f.call('principal','approve',{proposalId,reviewDigest:v.body.reviewDigest,challenge:v.body.challenge});
 await f.call('agent','apply',{proposalId});await f.call('observer','observe',{proposalId});
 const snapshot=await f.call('audit','audit-snapshot',{proposalIds:[proposalId]});assert.equal(snapshot.status,200);
 const snapshotText=JSON.stringify(snapshot.body),anchorText=await readFile(f.config.auditAnchorPath,'utf8');
 await f.service.close();
 const newParent=join(f.base,'recovery');await mkdir(newParent,{mode:0o700});
 const fresh={...f.config,root:join(newParent,'run'),operatorKeyDir:join(newParent,'vault'),identityDir:join(newParent,'identity'),auditAnchorPath:join(newParent,'anchor','public.json'),
  port:0,transport:'https',tlsCertPath:f.tls.certPath,tlsKeyPath:f.tls.keyPath};
 const archiveDir=join(newParent,'history'),{recoverPilotHistory}=await import('../packages/integrations/pilot/src/recovery.mjs');
 const {chmod}=await import('node:fs/promises');t.after(()=>chmod(archiveDir,0o700).catch(()=>{}));
 await recoverPilotHistory({snapshotText,anchorText,archiveDir,fresh,targets:['README.md']});
 const {readdir}=await import('node:fs/promises');
 assert.deepEqual(await readdir(join(fresh.root,'ledger')),[]);
 assert.deepEqual(await readdir(join(fresh.root,'proposals')),[]);
 assert.equal(await readFile(f.target,'utf8'),'After recovery proof\n');
 const restored=await startPilotServer(fresh,{transport:'https',tlsCertPath:f.tls.certPath,tlsKeyPath:f.tls.keyPath});t.after(()=>restored.close());
 const result=await tlsRequest(restored.url+'/v1/apply',{ca:f.tls.ca,headers:{Authorization:'Bearer '+await f.issuer.token('agent')},body:{proposalId}});
 assert.equal(result.status,409);
 await assert.rejects(readFile(join(fresh.root,'workspace','README.md')));
 const {verifySignedSnapshot}=await import('../packages/integrations/audit/src/snapshot-verify.mjs');
 assert.equal((await verifySignedSnapshot(await readFile(join(archiveDir,'historical-snapshot.json'),'utf8'),anchorText)).authenticated,true);
 await assert.rejects(verifySignedSnapshot(snapshotText,await readFile(fresh.auditAnchorPath,'utf8')));
 await chmod(archiveDir,0o700); // temporary fixture disposal only
});
test('anonymous health and invalid bearer admission cannot spend scoped authenticated quota',async t=>{
 const f=await tlsFixture(t,{rateLimit:{global:3,subject:3}});if(!f)return;
 for(let i=0;i<3;i++)assert.equal((await tlsRequest(f.service.url+'/healthz',{method:'GET',ca:f.tls.ca})).status,200);
 for(let i=0;i<3;i++)await f.call(null,'audit',{proposalId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'});
 const auth=await f.call('audit','availability',{});assert.equal(auth.status,200);
});
test('service rejects reused agent attribution key and overly permissive protected role private key',async t=>{
 const f=await tlsFixture(t);if(!f)return;
 const trust=JSON.parse(await readFile(join(f.vault,'trusted-keys.json'),'utf8'));
 const oldKey=await readFile(join(f.identityDir,'attribution.pem')),oldPublic=await readFile(join(f.identityDir,'attribution-public.json'));
 await writeFile(join(f.identityDir,'attribution.pem'),await readFile(join(f.root,'keys','agent.pem')));
 await writeFile(join(f.identityDir,'attribution-public.json'),JSON.stringify({'pilot-attribution':trust['text-workspace-agent']}));
 await assert.rejects(startPilotServer(f.config,{transport:'https',tlsCertPath:f.tls.certPath,tlsKeyPath:f.tls.keyPath}));
 await writeFile(join(f.identityDir,'attribution.pem'),oldKey);await writeFile(join(f.identityDir,'attribution-public.json'),oldPublic);
 await (await import('node:fs/promises')).chmod(join(f.vault,'principal.pem'),0o644);
 await assert.rejects(startPilotServer(f.config,{transport:'https',tlsCertPath:f.tls.certPath,tlsKeyPath:f.tls.keyPath}));
});
test('agent regular quota cannot exhaust audit and principal reserved authenticated capacity',async t=>{
 const f=await tlsFixture(t,{rateLimit:{global:2,subject:3}});if(!f)return;
 for(let i=0;i<2;i++)assert.equal((await f.call('agent','apply',{proposalId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'})).status,409);
 assert.equal((await f.call('agent','apply',{proposalId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'})).status,429);
 assert.equal((await f.call('audit','availability',{})).status,200);
 assert.equal((await f.call('principal','revoke',{proposalId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',approvalDigest:'0'.repeat(64)})).status,409);
});
