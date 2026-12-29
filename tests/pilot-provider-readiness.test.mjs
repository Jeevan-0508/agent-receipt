import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import https from 'node:https';
import {sign} from 'node:crypto';
import {generateSigner,sha256} from '../packages/core/src/index.mjs';
import {TEXT_ROLES} from '../packages/core/src/text-profile.mjs';
import {initializeExternalBrokerWorkspace} from '../packages/integrations/text/src/workflow.mjs';
import {initializeExternalPilotIdentity,startPilotServer} from '../packages/integrations/pilot/src/service.mjs';
import {TRANSIT_ROLE_KEYS} from '../packages/integrations/pilot/src/transit-audit.mjs';
import {makeTestTLS,tlsRequest} from './helpers/pilot-tls-fixture.mjs';
import {identityFixture} from './helpers/pilot-issuer.mjs';
async function fixture(t){
 if(process.platform!=='linux'){t.skip('protected Linux pilot');return null;}
 const base=await mkdtemp(join(tmpdir(),'receipt-readiness-'));t.after(()=>rm(base,{force:true,recursive:true}));
 const root=join(base,'run'),vault=join(base,'vault'),identityDir=join(base,'identity'),anchorDir=join(base,'anchor'),credentials=join(base,'creds');
 const ids={...TEXT_ROLES,attribution:'pilot-attribution',audit:'pilot-audit-snapshot'},signers=Object.fromEntries(Object.entries(ids).map(([role,id])=>[role,generateSigner(id)]));
 await initializeExternalBrokerWorkspace(root,['README.md'],vault,Object.fromEntries(Object.entries(TEXT_ROLES).map(([role,id])=>[id,signers[role].publicKey])));await initializeExternalPilotIdentity(identityDir,signers.attribution.publicKey);await mkdir(anchorDir,{mode:0o700});await mkdir(credentials,{mode:0o700});
 const target=join(root,'workspace','README.md');await writeFile(target,'Before\n');
 const issuer=await identityFixture(),scope={issuerRef:sha256({issuer:issuer.options.issuer}),tenantRef:sha256({issuer:issuer.options.issuer,tenant:issuer.options.tenant})};const meta=JSON.parse(await readFile(join(root,'text-run.json'),'utf8'));scope.runRef=sha256({...scope,runId:meta.runId});const auditAnchorPath=join(anchorDir,'public.json');await writeFile(auditAnchorPath,JSON.stringify({profile:'agent-receipt.audit-anchor.v1',version:'1',signer:'pilot-audit-snapshot',publicKey:signers.audit.publicKey,scope}),{mode:0o600});
 const tls=await makeTestTLS(join(base,'tls')),caPath=join(base,'provider-ca.pem');await writeFile(caPath,tls.ca,{mode:0o600});let denied=null;const requests=[];
 const provider=https.createServer({cert:await readFile(tls.certPath),key:await readFile(tls.keyPath)},async(req,res)=>{
  const role=Object.keys(TRANSIT_ROLE_KEYS).find(r=>req.url==='/v1/transit/sign/'+TRANSIT_ROLE_KEYS[r]);if(!role||req.headers['x-vault-token']!=='synthetic-'+role+'-token'){res.writeHead(403);res.end();return;}
  const chunks=[];for await(const chunk of req)chunks.push(chunk);const raw=Buffer.from(JSON.parse(Buffer.concat(chunks).toString()).input,'base64'),data=JSON.parse(raw.toString());requests.push({role,profile:data.profile});
  if(denied===role||denied==='all'||denied==='attribution-event'&&role==='attribution'&&data.profile==='agent-receipt.pilot-attribution.v1'||denied==='agent-execution'&&role==='agent'&&data.kind==='execution'){res.writeHead(403);res.end();return;}
  res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({data:{signature:'vault:v1:'+sign(null,raw,signers[role].privateKey).toString('base64')}}));
 });await new Promise(r=>provider.listen(0,'127.0.0.1',r));t.after(()=>{provider.closeAllConnections();provider.close();});
 const configs={};for(const role of Object.keys(signers)){const tokenPath=join(credentials,role);await writeFile(tokenPath,'synthetic-'+role+'-token',{mode:0o600});configs[role]={mode:'openbao-transit-v1',url:'https://127.0.0.1:'+provider.address().port,caPath,tokenPath,keyVersion:1};}
 const config={root,operatorKeyDir:vault,identityDir,...issuer.options,auditAnchorPath,auditTransit:configs.audit,roleTransit:Object.fromEntries(['agent','attribution','observer','principal'].map(r=>[r,configs[r]])),transport:'https'};
 const options={transport:'https',tlsCertPath:tls.certPath,tlsKeyPath:tls.keyPath};
 async function start(extra={}){const service=await startPilotServer(config,{...options,...extra});t.after(()=>service.close());const call=async(role,route,body={})=>tlsRequest(service.url+'/v1/'+route,{ca:tls.ca,headers:{Authorization:'Bearer '+await issuer.token(role)},body});return {service,call};}
 return {base,root,target,requests,deny:x=>denied=x,start};
}
test('all five pinned provider keys must pass fixed startup preflight; live audit readiness is authenticated',async t=>{
 const f=await fixture(t);if(!f)return;f.deny('observer');await assert.rejects(f.start());assert.equal((await readdir(join(f.root,'proposals'))).length,0);
 f.deny(null);f.requests.length=0;const {call}=await f.start();assert.deepEqual(f.requests.sort((a,b)=>a.role.localeCompare(b.role)),['agent','attribution','audit','observer','principal'].map(role=>({role,profile:'agent-receipt.transit-readiness.v1'})));
 assert.equal((await call('agent','readiness')).status,403);assert.equal((await call('audit','readiness')).body.status,'READY');
 f.deny('agent');assert.equal((await call('audit','readiness')).body.status,'NOT_READY');assert.equal((await call('agent','propose',{filename:'README.md',operation:'replace',text:'not ready'})).status,409);assert.equal((await readdir(join(f.root,'proposals'))).length,0);assert.equal(await readFile(f.target,'utf8'),'Before\n');
});
test('attribution signing outage precedes proposal persistence and interruption creates bounded inert orphan',async t=>{
 const f=await fixture(t);if(!f)return;const {call}=await f.start({checkpoint:stage=>{if(stage==='proposal_persisted_before_attribution')throw new Error('injected interruption');}});
 f.deny('attribution-event');const args={filename:'README.md',operation:'replace',text:'After\n'};assert.equal((await call('agent','propose',args)).status,409);assert.equal((await readdir(join(f.root,'proposals'))).length,0);
 f.deny(null);const uncertain=await call('agent','propose',args);assert.equal(uncertain.status,409);assert.equal(uncertain.body.error,'reconcile_required');const ids=await readdir(join(f.root,'proposals'));assert.equal(ids.length,1);
 assert.equal((await call('audit','readiness')).body.orphanedProposals,1);assert.equal((await call('audit','readiness')).body.status,'NOT_READY');assert.equal((await call('observer','prepare',{proposalId:ids[0]})).status,409);assert.equal((await call('agent','apply',{proposalId:ids[0]})).status,409);assert.equal(await readFile(f.target,'utf8'),'Before\n');
});

test('provider loss at execution evidence after readiness leaves consumed mutation uncertain and unreplayable',async t=>{
 const f=await fixture(t);if(!f)return;const {call}=await f.start();const p=await call('agent','propose',{filename:'README.md',operation:'replace',text:'After\n'});assert.equal(p.status,200);const proposalId=p.body.proposalId;await call('observer','prepare',{proposalId});const v=await call('principal','preview',{proposalId});assert.equal((await call('principal','approve',{proposalId,reviewDigest:v.body.reviewDigest,challenge:v.body.challenge})).status,200);
 f.deny('agent-execution');const result=await call('agent','apply',{proposalId});assert.equal(result.body.error,'reconcile_required');assert.equal(await readFile(f.target,'utf8'),'After\n');f.deny(null);assert.equal((await call('agent','apply',{proposalId})).status,409);assert.notEqual((await call('audit','audit',{proposalId})).body.pilotOverall,'VERIFIED');
});

test('partial proposal directory publication is reconciliation-required and never creates an active grant',async t=>{
 const f=await fixture(t);if(!f)return;const {call}=await f.start({checkpoint:stage=>{if(stage==='proposal_directory_created_before_record')throw new Error('injected interruption');}});
 const result=await call('agent','propose',{filename:'README.md',operation:'replace',text:'After\n'});assert.equal(result.status,409);assert.equal(result.body.error,'reconcile_required');const ids=await readdir(join(f.root,'proposals'));assert.equal(ids.length,1);
 assert.equal((await call('audit','readiness')).body.status,'NOT_READY');assert.equal((await call('audit','readiness')).body.orphanedProposals,1);assert.equal((await call('agent','apply',{proposalId:ids[0]})).status,409);assert.equal(await readFile(f.target,'utf8'),'Before\n');
});
