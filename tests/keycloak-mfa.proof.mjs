import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {decodeJwt} from 'jose';
import {startLocalKeycloak} from './helpers/keycloak-local.mjs';
import {tlsRequest} from './helpers/pilot-tls-fixture.mjs';
import {initializeBrokerWorkspace} from '../packages/integrations/text/src/workflow.mjs';
import {initializePilotIdentity,startPilotServer} from '../packages/integrations/pilot/src/service.mjs';
import {initializePilotAuditKey} from '../packages/integrations/pilot/src/snapshot-key.mjs';
import {verifySignedSnapshot} from '../packages/integrations/audit/src/snapshot-verify.mjs';

test('genuine stock Keycloak password + TOTP PKCE LoA gates independently reviewed approval',async t=>{
 if(!process.env.KEYCLOAK_HOME){t.skip('explicit verified Keycloak distribution required');return;}
 const k=await startLocalKeycloak(process.env.KEYCLOAK_HOME,{withMfa:true});t.after(()=>k.stop());
 const roles=['agent','observer','audit'],issued={},subjects={};
 for(const role of roles){issued[role]=(await k.token(role)).access_token;subjects[role]=decodeJwt(issued[role]).sub;}
 const low=await k.pkceLogin({acrLevel:'1'}),l=decodeJwt(low.access_token);subjects.principal=l.sub;
 assert.equal(l.acr,'1');assert.ok(Number.isInteger(l.auth_time));
 assert.equal((await k.pkceLogin({acrLevel:'2',wrongOtp:true})).wrongOtpDenied,true);
 const high=await k.pkceLogin({acrLevel:'2'}),h=decodeJwt(high.access_token);
 assert.equal(h.acr,'2');assert.equal(h.sub,l.sub);assert.equal(h.client_id,l.client_id);assert.ok(Number.isInteger(h.auth_time));
 const live=await k.introspect('principal',high.access_token);assert.equal(live.active,true);assert.equal(live.claims.acr,h.acr);assert.equal(live.claims.auth_time,h.auth_time);
 const base=join(k.base,'step-up');await mkdir(base,{mode:0o700});
 const root=join(base,'run'),vault=join(base,'vault'),identityDir=join(base,'identity'),anchorDir=join(base,'anchor');
 await initializeBrokerWorkspace(root,['README.md'],vault);await initializePilotIdentity(identityDir);await mkdir(anchorDir,{mode:0o700});
 const target=join(root,'workspace','README.md');await writeFile(target,'Before\n');
 const config={issuer:k.issuer,audience:k.audience,tenant:k.tenant,subjects,clients:{...k.clients,principal:high.clientId},scopes:{...k.scopes,principal:'openid pilot:approve'},jwks:{keys:await k.jwks()},providerProfile:'keycloak-at+jwt-v1',principalAssurance:{requiredAcr:'2',maxAuthAgeSeconds:15},introspection:await k.provisionIntrospection(join(k.base,'step-up-introspection')),port:0,transport:'https',tlsCertPath:k.tls.certPath,tlsKeyPath:k.tls.keyPath,root,operatorKeyDir:vault,identityDir,auditAnchorPath:join(anchorDir,'public.json')};
 await initializePilotAuditKey(config);
 const service=await startPilotServer(config,{transport:'https',tlsCertPath:k.tls.certPath,tlsKeyPath:k.tls.keyPath});t.after(()=>service.close());
 const call=(role,route,body={},token=issued[role])=>tlsRequest(service.url+'/v1/'+route,{ca:k.tls.ca,headers:{Authorization:'Bearer '+token},body});
 const p=await call('agent','propose',{filename:'README.md',operation:'replace',text:'Approved MFA\n'});assert.equal(p.status,200);const proposalId=p.body.proposalId;
 assert.equal((await call('observer','prepare',{proposalId})).status,200);
 assert.equal((await call('principal','preview',{proposalId},low.access_token)).status,401);
 assert.equal((await call('principal','preview',{proposalId},high.id_token)).status,401);
 assert.equal(await readFile(target,'utf8'),'Before\n');
 const v=await call('principal','preview',{proposalId},high.access_token);assert.equal(v.status,200);assert.equal(v.body.beforeText,'Before\n');assert.equal(v.body.afterText,'Approved MFA\n');
 assert.equal((await call('principal','approve',{proposalId,reviewDigest:v.body.reviewDigest,challenge:v.body.challenge},high.access_token)).status,200);
 assert.equal((await call('agent','apply',{proposalId})).body.overall,'INDETERMINATE');assert.equal(await readFile(target,'utf8'),'Approved MFA\n');
 assert.equal((await call('observer','observe',{proposalId})).body.overall,'VERIFIED');
 const audit=await call('audit','audit-snapshot',{proposalIds:[proposalId]});assert.equal(audit.status,200);assert.equal((await verifySignedSnapshot(JSON.stringify(audit.body),await readFile(config.auditAnchorPath,'utf8'))).payload.rows[0].pilotOverall,'VERIFIED');
 const p2=await call('agent','propose',{filename:'README.md',operation:'replace',text:'Denied stale approval\n'});assert.equal(p2.status,200);const id2=p2.body.proposalId;assert.equal((await call('observer','prepare',{proposalId:id2})).status,200);
 // Stock Keycloak rejects reuse of a TOTP time step. Wait for the next one.
 await new Promise(r=>setTimeout(r,Math.max(0,30_000-Date.now()%30_000+1000)));
 const fresh=await k.pkceLogin({acrLevel:'2'}),f=decodeJwt(fresh.access_token);const v2=await call('principal','preview',{proposalId:id2},fresh.access_token);assert.equal(v2.status,200);
 await new Promise(r=>setTimeout(r,Math.max(0,(f.auth_time+17)*1000-Date.now())));assert.ok(Date.now()/1000<f.exp);
 assert.equal((await k.introspect('principal',fresh.access_token)).active,true);
 assert.equal((await call('principal','approve',{proposalId:id2,reviewDigest:v2.body.reviewDigest,challenge:v2.body.challenge},fresh.access_token)).status,401);
 assert.equal((await call('agent','apply',{proposalId:id2})).status,409);assert.equal(await readFile(target,'utf8'),'Approved MFA\n');
 console.log('Actual provider LoA1 low and ID token denied; wrong OTP denied; genuine password+TOTP LoA2 with matching live claims independently reviewed and signed VERIFIED; still-active stale LoA2 denied before approval/apply.');
});
