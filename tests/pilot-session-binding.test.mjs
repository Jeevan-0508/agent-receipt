import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,readFile,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import https from 'node:https';
import {decodeJwt} from 'jose';
import {makeTestTLS,tlsRequest} from './helpers/pilot-tls-fixture.mjs';
import {identityFixture} from './helpers/pilot-issuer.mjs';
import {initializeBrokerWorkspace} from '../packages/integrations/text/src/workflow.mjs';
import {initializePilotIdentity,startPilotServer} from '../packages/integrations/pilot/src/service.mjs';
import {validatePilotConfig} from '../packages/integrations/pilot/src/config.mjs';
async function fixture(t){
 if(process.platform!=='linux'){t.skip('protected Linux pilot');return null;}
 const base=await mkdtemp(join(tmpdir(),'receipt-session-binding-'));t.after(()=>rm(base,{force:true,recursive:true}));
 const tls=await makeTestTLS(join(base,'tls')),issuer=await identityFixture(),root=join(base,'run'),vault=join(base,'vault'),identityDir=join(base,'identity');
 await initializeBrokerWorkspace(root,['README.md'],vault);await initializePilotIdentity(identityDir);const target=join(root,'workspace','README.md');await writeFile(target,'Before\n');
 // Synthetic issuer fixture (not real Keycloak): independently signed JWTs and
 // actual pinned TLS introspection echo only the tested active claims.
 const idp=https.createServer({cert:await readFile(tls.certPath),key:await readFile(tls.keyPath)},(req,res)=>{const chunks=[];req.on('data',c=>chunks.push(c));req.on('end',()=>{const token=new URLSearchParams(Buffer.concat(chunks).toString()).get('token');res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({...decodeJwt(token),active:true}));});});
 await new Promise(r=>idp.listen(0,'127.0.0.1',r));t.after(()=>{idp.closeAllConnections();idp.close();});
 const iss='https://127.0.0.1:'+idp.address().port+'/realms/synthetic',caPath=join(base,'ca.pem'),credentialsPath=join(base,'credentials.json');await writeFile(caPath,tls.ca,{mode:0o600});await writeFile(credentialsPath,JSON.stringify({clientId:'resource-test',clientSecret:'synthetic-secret-long-enough'}),{mode:0o600});
 const config={root,operatorKeyDir:vault,identityDir,...issuer.options,issuer:iss,providerProfile:'keycloak-at+jwt-v1',introspection:{endpoint:iss+'/protocol/openid-connect/token/introspect',caPath,credentialsPath},port:0,transport:'https',tlsCertPath:tls.certPath,tlsKeyPath:tls.keyPath};
 const makeToken=(role,jti)=>issuer.token(role,{iss,azp:issuer.options.clients[role],typ:'Bearer',jti});
 return {target,tls,config,makeToken};
}
test('online identity and step-up cannot use insecure HTTP transport',async t=>{
 const f=await fixture(t);if(!f)return;
 const {tlsCertPath,tlsKeyPath,...rest}=f.config,plain={...rest,transport:'http-dev'};
 assert.throws(()=>validatePilotConfig(plain));await assert.rejects(startPilotServer(plain));assert.equal(await readFile(f.target,'utf8'),'Before\n');
});
test('online principal exact preview challenge binds same signed token, not just same subject',async t=>{
 const f=await fixture(t);if(!f)return;const service=await startPilotServer(f.config,{transport:'https',tlsCertPath:f.tls.certPath,tlsKeyPath:f.tls.keyPath});t.after(()=>service.close());
 const tokens={agent:await f.makeToken('agent','agent-1'),observer:await f.makeToken('observer','observer-1'),principal:await f.makeToken('principal','principal-session-1'),audit:await f.makeToken('audit','audit-1')};
 const other=await f.makeToken('principal','principal-session-2');const call=(role,route,body,token=tokens[role])=>tlsRequest(service.url+'/v1/'+route,{ca:f.tls.ca,headers:{Authorization:'Bearer '+token},body});
 const p=await call('agent','propose',{filename:'README.md',operation:'replace',text:'After session\n'});assert.equal(p.status,200);const proposalId=p.body.proposalId;assert.equal((await call('observer','prepare',{proposalId})).status,200);
 const v=await call('principal','preview',{proposalId});assert.equal(v.status,200);const args={proposalId,reviewDigest:v.body.reviewDigest,challenge:v.body.challenge};
 assert.equal((await call('principal','approve',args,other)).status,409);assert.equal(await readFile(f.target,'utf8'),'Before\n');
 assert.equal((await call('principal','approve',args)).status,200);assert.equal((await call('agent','apply',{proposalId})).body.overall,'INDETERMINATE');assert.equal((await call('observer','observe',{proposalId})).body.overall,'VERIFIED');assert.equal((await call('audit','audit',{proposalId})).body.pilotOverall,'VERIFIED');
 const stored=await readFile(join(f.config.identityDir,proposalId+'-preview.json'),'utf8');assert.equal(stored.includes(tokens.principal),false);assert.equal(stored.includes('principal-session-1'),false);
});
