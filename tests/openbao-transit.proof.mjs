import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,rm,access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,isAbsolute} from 'node:path';
import {randomBytes,createPublicKey} from 'node:crypto';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createServer} from 'node:net';
import https from 'node:https';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {initializeBrokerWorkspace} from '../packages/integrations/text/src/workflow.mjs';
import {initializePilotIdentity,startPilotServer} from '../packages/integrations/pilot/src/service.mjs';
import {createSnapshotSigner} from '../packages/integrations/pilot/src/snapshot-key.mjs';
import {verifySignedSnapshot} from '../packages/integrations/audit/src/snapshot-verify.mjs';
import {sha256,canonicalBytes} from '../packages/core/src/index.mjs';
import {makeTestTLS,tlsRequest} from './helpers/pilot-tls-fixture.mjs';
import {TRANSIT_ROLE_KEYS} from '../packages/integrations/pilot/src/transit-audit.mjs';
import {identityFixture} from './helpers/pilot-issuer.mjs';
const exec=promisify(execFile),key='agent-receipt-audit-snapshot',other='receipt-other-key';
const delay=ms=>new Promise(r=>setTimeout(r,ms));
function ask(url,ca,token,path,method='POST',data={}){
 return new Promise((resolve,reject)=>{
  const b=method==='GET'?null:Buffer.from(JSON.stringify(data));
  const req=https.request(url+'/v1/'+path,{method,ca,minVersion:'TLSv1.3',rejectUnauthorized:true,agent:false,headers:{'X-Vault-Token':token,...(b?{'Content-Type':'application/json','Content-Length':b.length}:{})}},res=>{
   const chunks=[];let n=0;res.on('data',c=>{n+=c.length;if(n>64_000){req.destroy();reject(new Error('oversize'));}else chunks.push(c);});
   res.on('end',()=>{try{const bytes=Buffer.concat(chunks);resolve({status:res.statusCode,body:bytes.length?JSON.parse(bytes.toString()):null});}catch{reject(new Error('bad response'));}});
  });req.on('error',()=>reject(new Error('provider connection unavailable')));req.setTimeout(3000,()=>req.destroy());req.end(b);
 });
}
async function port(){const s=createServer();await new Promise(r=>s.listen(0,'127.0.0.1',r));const p=s.address().port;await new Promise(r=>s.close(r));return p;}
async function stop(child){if(child.exitCode!==null||child.signalCode!==null)return;const done=new Promise(r=>child.once('close',r));child.kill('SIGTERM');const timer=setTimeout(()=>child.kill('SIGKILL'),3000);await done;clearTimeout(timer);}
async function provider(t,base,bin){
 assert.ok(isAbsolute(bin));const v=await exec(bin,['version']);assert.match(v.stdout,/OpenBao v2\.7\.4\b/);
 const dir=join(base,'bao'),tlsDir=join(dir,'tls');await mkdir(dir,{mode:0o700});await mkdir(tlsDir,{mode:0o700});
 const p=await port(),url='https://127.0.0.1:'+p,rootToken=randomBytes(32).toString('hex');
 const child=spawn(bin,['server','-dev-tls','-dev-no-store-token','-dev-listen-address=127.0.0.1:'+p,'-dev-tls-cert-dir='+tlsDir],{cwd:dir,env:{PATH:'/usr/bin:/bin',HOME:dir,BAO_DEV_ROOT_TOKEN_ID:rootToken},stdio:['ignore','pipe','pipe']});
 // The dev server prints sensitive synthetic root material by design. Drain
 // and discard output rather than persisting or reporting it.
 child.stdout.resume();child.stderr.resume();t.after(()=>stop(child));
 const caPath=join(tlsDir,'vault-ca.pem');let ca,ready=false;
 for(let i=0;i<80;i++){try{ca=await readFile(caPath);const h=await ask(url,ca,rootToken,'sys/health','GET');if(h.status===200){ready=true;break;}}catch{}await delay(100);}
 assert.equal(ready,true,'verified local OpenBao dev TLS startup');
 const request=(path,method,data,token=rootToken)=>ask(url,ca,token,path,method,data);
 assert.equal((await request('sys/mounts/transit','POST',{type:'transit'})).status,204);
 for(const name of [key,other])assert.equal((await request('transit/keys/'+name,'POST',{type:'ed25519',derived:false,exportable:false,allow_plaintext_backup:false,auto_rotate_period:'0s'})).status,200);
 const meta=await request('transit/keys/'+key,'GET');assert.equal(meta.status,200);assert.equal(meta.body.data.exportable,false);assert.equal(meta.body.data.allow_plaintext_backup,false);assert.equal(meta.body.data.type,'ed25519');assert.equal(meta.body.data.latest_version,1);
 const publicKey=version=>createPublicKey({key:{kty:'OKP',crv:'Ed25519',x:Buffer.from(version.public_key,'base64').toString('base64url')},format:'jwk'}).export({format:'der',type:'spki'}).toString('base64url');
 const spki=publicKey(meta.body.data.keys['1']);
 assert.equal((await request('sys/policies/acl/receipt-audit-only','PUT',{policy:`path "transit/sign/${key}" { capabilities = ["update"] }`})).status,204);
 const tok=await request('auth/token/create','POST',{policies:['receipt-audit-only'],no_default_policy:true,ttl:'10m',renewable:false});assert.equal(tok.status,200);const token=tok.body.auth.client_token;
 for(const [path,method,body] of [['transit/export/signing-key/'+key,'GET'],['transit/backup/'+key,'GET'],['transit/keys/'+key,'GET'],['transit/keys/'+key+'/rotate','POST',{}],['transit/sign/'+other,'POST',{input:'YQ==',key_version:1}]])assert.equal((await request(path,method,body,token)).status,403);
 assert.ok((await request('transit/export/signing-key/'+key,'GET')).status>=400);
 return {url,caPath,spki,publicKey,token,request,child};
}
test('actual OpenBao Transit non-exportable Ed25519 signs externally, supports existing CLI and dashboard verification, and fails closed',async t=>{
 const bin=process.env.OPENBAO_BIN;if(!bin){t.skip('operator-provisioned checksum-verified OpenBao 2.7.4 binary required');return;}
 const base=await mkdtemp(join(tmpdir(),'receipt-openbao-proof-'));t.after(()=>rm(base,{recursive:true,force:true}));
 const bao=await provider(t,base,bin);
 const root=join(base,'run'),vault=join(base,'vault'),identityDir=join(base,'identity'),anchorDir=join(base,'anchor'),credentialDir=join(base,'credential');
 await initializeBrokerWorkspace(root,['README.md'],vault);await initializePilotIdentity(identityDir);await mkdir(anchorDir,{mode:0o700});await mkdir(credentialDir,{mode:0o700});
 const target=join(root,'workspace','README.md');await writeFile(target,'Synthetic before\n');
 const issuer=await identityFixture(),scope={issuerRef:sha256({issuer:issuer.options.issuer}),tenantRef:sha256({issuer:issuer.options.issuer,tenant:issuer.options.tenant})};
 const meta=JSON.parse(await readFile(join(root,'text-run.json'),'utf8'));scope.runRef=sha256({...scope,runId:meta.runId});
 const auditAnchorPath=join(anchorDir,'public.json'),tokenPath=join(credentialDir,'token');
 await writeFile(auditAnchorPath,JSON.stringify({profile:'agent-receipt.audit-anchor.v1',version:'1',signer:'pilot-audit-snapshot',publicKey:bao.spki,scope}),{mode:0o600});
 await writeFile(tokenPath,bao.token,{mode:0o600});
 const config={root,operatorKeyDir:vault,identityDir,...issuer.options,auditAnchorPath,auditTransit:{mode:'openbao-transit-v1',url:bao.url,caPath:bao.caPath,tokenPath,keyVersion:1}};
 const tls=await makeTestTLS(join(base,'pilot-tls')),service=await startPilotServer(config,{transport:'https',tlsCertPath:tls.certPath,tlsKeyPath:tls.keyPath});t.after(()=>service.close());
 const call=async(role,route,body)=>tlsRequest(service.url+'/v1/'+route,{ca:tls.ca,headers:{Authorization:'Bearer '+await issuer.token(role)},body});
 const p=await call('agent','propose',{filename:'README.md',operation:'replace',text:'Synthetic after\n'});assert.equal(p.status,200);const proposalId=p.body.proposalId;
 assert.equal((await call('agent','apply',{proposalId})).status,409);assert.equal((await call('observer','prepare',{proposalId})).status,200);
 const preview=await call('principal','preview',{proposalId});assert.equal(preview.body.afterText,'Synthetic after\n');
 assert.equal((await call('principal','approve',{proposalId,reviewDigest:preview.body.reviewDigest,challenge:preview.body.challenge})).status,200);
 assert.equal((await call('agent','apply',{proposalId})).body.overall,'INDETERMINATE');assert.equal((await call('observer','observe',{proposalId})).body.overall,'VERIFIED');assert.equal(await readFile(target,'utf8'),'Synthetic after\n');
 const args={proposalIds:Array(16).fill(proposalId)},result=await call('audit','audit-snapshot',args);assert.equal(result.status,200);assert.ok(canonicalBytes(result.body.payload).length>4096);
 const snapshot=JSON.stringify(result.body),anchor=await readFile(auditAnchorPath,'utf8');const checked=await verifySignedSnapshot(snapshot,anchor);assert.equal(checked.authenticated,true);assert.ok(checked.payload.rows.every(r=>r.pilotOverall==='VERIFIED'));
 assert.equal(snapshot.includes('Synthetic after'),false);assert.equal(snapshot.includes(bao.token),false);assert.equal(snapshot.includes(proposalId),false);await assert.rejects(access(join(identityDir,'audit-snapshot.pem')));
 const snapshotPath=join(base,'snapshot.json');await writeFile(snapshotPath,snapshot,{mode:0o600});const cli=fileURLToPath(new URL('../cli/verify-audit-snapshot.mjs',import.meta.url));assert.equal(JSON.parse((await exec(process.execPath,[cli,'--snapshot',snapshotPath,'--trusted-anchor',auditAnchorPath])).stdout).authenticated,true);
 // The dashboard uses the same browser WebCrypto verifier. Optionally exercise
 // the real built offline page, including its import controls.
 if(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH){
  const {chromium}=await import('playwright'),browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,headless:true,chromiumSandbox:true});
  try{const page=await browser.newPage();await page.goto(pathToFileURL(fileURLToPath(new URL('../apps/web/dist/audit.html',import.meta.url))).href);await page.getByLabel('Choose independent public audit anchor').setInputFiles(auditAnchorPath);await page.getByLabel('Choose signed audit snapshot').setInputFiles(snapshotPath);await page.getByRole('button',{name:'Authenticate snapshot'}).click();await page.getByText('Snapshot signature authenticated',{exact:true}).waitFor();assert.equal(await page.locator('[data-testid="signed-row"]').count(),16);}finally{await browser.close();}
 }
 const badVersion={...config,auditTransit:{...config.auditTransit,keyVersion:2}};const bad=await createSnapshotSigner(badVersion);const rows=checked.payload.rows.map(({duplicate,conflict,pilotOverall,...r})=>r);await assert.rejects(bad.signRows(rows));
 const wrongCA={...config,auditTransit:{...config.auditTransit,caPath:join(base,'pilot-tls','ca.crt')}};await assert.rejects((await createSnapshotSigner(wrongCA)).signRows(rows));
 const wrongTokenPath=join(credentialDir,'wrong-token');await writeFile(wrongTokenPath,'hvs.synthetic-wrong-token',{mode:0o600});await assert.rejects((await createSnapshotSigner({...config,auditTransit:{...config.auditTransit,tokenPath:wrongTokenPath}})).signRows(rows));
 // Rotate to v2 and deliberately keep old independently pinned v1 anchor: no
 // silent acceptance of the new key, even though provider can sign v2.
 assert.equal((await bao.request('transit/keys/'+key+'/rotate','POST',{})).status,200);await assert.rejects(bad.signRows(rows));
 // Revocation independently denies a still-permitted v1 key.
 assert.equal((await call('audit','audit-snapshot',args)).status,200);
 assert.equal((await bao.request('auth/token/revoke','POST',{token:bao.token})).status,204);assert.equal((await call('audit','audit-snapshot',args)).status,409);
 // A new independently provisioned credential and anchor validate v2; v1 is then disabled.
 const newToken=await bao.request('auth/token/create','POST',{policies:['receipt-audit-only'],no_default_policy:true,ttl:'10m',renewable:false});assert.equal(newToken.status,200);
 const newTokenPath=join(credentialDir,'new-token');await writeFile(newTokenPath,newToken.body.auth.client_token,{mode:0o600});
 const sameV1=await createSnapshotSigner({...config,auditTransit:{...config.auditTransit,tokenPath:newTokenPath}});assert.ok(await sameV1.signRows(rows));
 assert.equal((await bao.request('transit/keys/'+key+'/config','POST',{min_encryption_version:2})).status,200);await assert.rejects(sameV1.signRows(rows));
 const newMeta=await bao.request('transit/keys/'+key,'GET');const newAnchorDir=join(base,'new-anchor');await mkdir(newAnchorDir,{mode:0o700});const newAnchorPath=join(newAnchorDir,'public.json');
 await writeFile(newAnchorPath,JSON.stringify({...JSON.parse(anchor),publicKey:bao.publicKey(newMeta.body.data.keys['2'])}),{mode:0o600});
 const rotatedSigner=await createSnapshotSigner({...config,auditAnchorPath:newAnchorPath,auditTransit:{...config.auditTransit,keyVersion:2,tokenPath:newTokenPath}});assert.equal((await verifySignedSnapshot(JSON.stringify(await rotatedSigner.signRows(rows)),await readFile(newAnchorPath,'utf8'))).authenticated,true);
 await stop(bao.child);await assert.rejects(rotatedSigner.signRows(rows));assert.equal((await call('audit','audit-snapshot',args)).status,409);
 assert.equal((await verifySignedSnapshot(snapshot,anchor)).authenticated,true);await assert.rejects(access(join(identityDir,'audit-snapshot.pem')));
});

test('actual all five independently scoped OpenBao keys provide public-only broker and attribution custody',async t=>{
 const bin=process.env.OPENBAO_BIN;if(!bin){t.skip('operator-provisioned checksum-verified OpenBao 2.7.4 binary required');return;}
 const base=await mkdtemp(join(tmpdir(),'receipt-external-all-proof-'));t.after(()=>rm(base,{recursive:true,force:true}));
 const bao=await provider(t,base,bin),root=join(base,'run'),vault=join(base,'vault'),identityDir=join(base,'identity'),anchorDir=join(base,'anchor'),credentialDir=join(base,'credential');
 await mkdir(anchorDir,{mode:0o700});await mkdir(credentialDir,{mode:0o700});
 const publicKeys={audit:bao.spki},tokens={audit:bao.token},configs={};
 for(const role of ['principal','observer','agent','attribution']){
  const keyName=TRANSIT_ROLE_KEYS[role];assert.equal((await bao.request('transit/keys/'+keyName,'POST',{type:'ed25519',derived:false,exportable:false,allow_plaintext_backup:false,auto_rotate_period:'0s'})).status,200);
  const meta=await bao.request('transit/keys/'+keyName,'GET');assert.equal(meta.body.data.exportable,false);assert.equal(meta.body.data.allow_plaintext_backup,false);publicKeys[role]=bao.publicKey(meta.body.data.keys['1']);
  assert.equal((await bao.request('sys/policies/acl/receipt-'+role+'-only','PUT',{policy:`path "transit/sign/${keyName}" { capabilities = ["update"] }`})).status,204);
  const tok=await bao.request('auth/token/create','POST',{policies:['receipt-'+role+'-only'],no_default_policy:true,ttl:'10m',renewable:false});assert.equal(tok.status,200);tokens[role]=tok.body.auth.client_token;
 }
 assert.equal(new Set(Object.values(publicKeys)).size,5);assert.equal(new Set(Object.values(tokens)).size,5);
 for(const role of Object.keys(tokens)){
  const tokenPath=join(credentialDir,role);await writeFile(tokenPath,tokens[role],{mode:0o600});configs[role]={mode:'openbao-transit-v1',url:bao.url,caPath:bao.caPath,tokenPath,keyVersion:1};
  for(const otherRole of Object.keys(tokens).filter(r=>r!==role))assert.equal((await bao.request('transit/sign/'+TRANSIT_ROLE_KEYS[otherRole],'POST',{input:'YQ==',key_version:1},tokens[role])).status,403);
  assert.equal((await bao.request('transit/export/signing-key/'+TRANSIT_ROLE_KEYS[role],'GET',undefined,tokens[role])).status,403);
 }
 const issuer=await identityFixture(),auditAnchorPath=join(anchorDir,'public.json');
 const tls=await makeTestTLS(join(base,'pilot-tls')),config={root,operatorKeyDir:vault,identityDir,...issuer.options,auditAnchorPath,auditTransit:configs.audit,roleTransit:Object.fromEntries(['agent','principal','observer','attribution'].map(r=>[r,configs[r]])),transport:'https',port:0,tlsCertPath:tls.certPath,tlsKeyPath:tls.keyPath};
 const configPath=join(base,'config.json'),provisionPath=join(base,'public-provision.json'),initCli=fileURLToPath(new URL('../cli/pilot-external-init.mjs',import.meta.url));
 await writeFile(configPath,JSON.stringify(config),{mode:0o600});await writeFile(provisionPath,JSON.stringify({targets:['README.md'],publicKeys}),{mode:0o600});
 await rm(anchorDir,{recursive:true});await exec(process.execPath,[initCli,'--config',configPath,'--public-provision',provisionPath]);await assert.rejects(exec(process.execPath,[initCli,'--config',configPath,'--public-provision',provisionPath]));
 const target=join(root,'workspace','README.md');await writeFile(target,'Before\n');
 const options={transport:'https',tlsCertPath:tls.certPath,tlsKeyPath:tls.keyPath};
 await assert.rejects(startPilotServer({...config,roleTransit:undefined},options));
 await assert.rejects(startPilotServer(config));
 const duplicatePath=join(credentialDir,'duplicate');await writeFile(duplicatePath,tokens.agent,{mode:0o600});
 await assert.rejects(startPilotServer({...config,roleTransit:{...config.roleTransit,principal:{...configs.principal,tokenPath:duplicatePath}}},options));
 await writeFile(join(root,'keys','agent.pem'),'forbidden-local-key',{mode:0o600});await assert.rejects(startPilotServer(config,options));await rm(join(root,'keys','agent.pem'));
 await writeFile(join(identityDir,'attribution.pem'),'forbidden-local-key',{mode:0o600});await assert.rejects(startPilotServer(config,options));await rm(join(identityDir,'attribution.pem'));
 const service=await startPilotServer(config,options);t.after(()=>service.close());
 const call=async(role,route,body)=>tlsRequest(service.url+'/v1/'+route,{ca:tls.ca,headers:{Authorization:'Bearer '+await issuer.token(role)},body});
 async function approved(text){const p=await call('agent','propose',{filename:'README.md',operation:'replace',text});assert.equal(p.status,200);const proposalId=p.body.proposalId;assert.equal((await call('observer','prepare',{proposalId})).status,200);const v=await call('principal','preview',{proposalId});assert.equal(v.status,200);assert.equal(v.body.afterText,text);assert.equal((await call('principal','approve',{proposalId,reviewDigest:v.body.reviewDigest,challenge:v.body.challenge})).status,200);return proposalId;}
 const proposalId=await approved('After\n');assert.equal((await call('agent','apply',{proposalId})).body.overall,'INDETERMINATE');assert.equal((await call('observer','observe',{proposalId})).body.overall,'VERIFIED');assert.equal(await readFile(target,'utf8'),'After\n');
 const report=await call('audit','audit-snapshot',{proposalIds:[proposalId]});assert.equal(report.status,200);assert.equal((await verifySignedSnapshot(JSON.stringify(report.body),await readFile(auditAnchorPath,'utf8'))).payload.rows[0].pilotOverall,'VERIFIED');
 for(const p of [join(root,'keys','agent.pem'),join(vault,'principal.pem'),join(vault,'observer.pem'),join(identityDir,'attribution.pem'),join(identityDir,'audit-snapshot.pem')])await assert.rejects(access(p));
 const revoked=await approved('Revoked before apply\n');const previewGrant=JSON.parse(await readFile(join(root,'proposals',revoked,'approval.json'),'utf8'));assert.equal((await call('principal','revoke',{proposalId:revoked,approvalDigest:previewGrant.digest})).status,200);assert.equal((await call('agent','apply',{proposalId:revoked})).status,409);assert.equal(await readFile(target,'utf8'),'After\n');
 const second=await approved('Uncertain\n');assert.equal((await bao.request('auth/token/revoke','POST',{token:tokens.agent})).status,204);
 const denied=await call('agent','apply',{proposalId:second});assert.equal(denied.status,409);assert.equal(await readFile(target,'utf8'),'After\n');
 assert.equal((await call('audit','readiness',{})).body.status,'NOT_READY');assert.equal((await call('agent','apply',{proposalId:second})).status,409);
 assert.notEqual((await call('audit','audit',{proposalId:second})).body.pilotOverall,'VERIFIED');
 console.log('Actual five separate non-exportable keys and 20 cross-role signing denials; public-only TLS broker signed verified action/audit; revoked execution credential denied before write and readiness NOT_READY.');
});
