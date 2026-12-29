import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import https from 'node:https';
import {makeTestTLS} from './helpers/pilot-tls-fixture.mjs';
import {createOnlineIntrospector} from '../packages/integrations/pilot/src/introspection.mjs';
async function fixture(t){
 if(process.platform!=='linux'||process.getuid?.()===0){t.skip('non-root Linux TLS test');return null;}
 const base=await mkdtemp(join(tmpdir(),'receipt-introspection-'));t.after(()=>rm(base,{recursive:true,force:true}));
 const tls=await makeTestTLS(join(base,'tls')),caPath=join(base,'ca.crt'),credentialsPath=join(base,'client.json');
 await writeFile(caPath,tls.ca,{mode:0o600});await writeFile(credentialsPath,JSON.stringify({clientId:'resource-test',clientSecret:'synthetic-secret-long-enough'}),{mode:0o600});
 let response,requestCount=0;
 const server=https.createServer({cert:await (await import('node:fs/promises')).readFile(tls.certPath),key:await (await import('node:fs/promises')).readFile(tls.keyPath)},(req,res)=>{
  requestCount++;req.resume();req.on('end',()=>{if(response==='redirect'){res.writeHead(302,{Location:'https://other.invalid'});res.end();return;}if(response==='timeout')return;res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(response));});
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>{server.closeAllConnections();server.close();});
 const issuer='https://127.0.0.1:'+server.address().port+'/realms/synthetic',config={issuer,providerProfile:'keycloak-at+jwt-v1',introspection:{endpoint:issuer+'/protocol/openid-connect/token/introspect',caPath,credentialsPath}};
 const claims={iss:issuer,aud:'pilot-resource',sub:'synthetic-subject',client_id:'pilot-agent',azp:'pilot-agent',scope:'pilot:action',tenant:'synthetic',jti:'token-id',iat:Math.floor(Date.now()/1000),exp:Math.floor(Date.now()/1000)+60,typ:'Bearer'};
 response={...claims,active:true};
 return {config,claims,set:r=>response=r,count:()=>requestCount,credentialsPath};
}
test('live bounded HTTPS active response must bind verified claims; inactive, mismatch, redirect and credential drift denied',async t=>{
 const f=await fixture(t);if(!f)return;
 const i=await createOnlineIntrospector(f.config);
 assert.equal(await i.verify('Bearer a.b.c',f.claims),true);
 f.set({...f.claims,active:false});await assert.rejects(i.verify('Bearer a.b.c',f.claims));
 for(const field of ['sub','client_id','azp','aud','iss','scope','tenant','jti','exp','iat']){
  f.set({...f.claims,active:true,[field]:'different'});
  await assert.rejects(i.verify('Bearer a.b.c',f.claims));
 }
 f.set('redirect');const before=f.count();await assert.rejects(i.verify('Bearer a.b.c',f.claims));assert.equal(f.count(),before+1);
 await writeFile(f.credentialsPath,JSON.stringify({clientId:'resource-test',clientSecret:'changed-synthetic-secret'}));
 f.set({...f.claims,active:true});await assert.rejects(i.verify('Bearer a.b.c',f.claims));
});
test('non-pinned endpoint, non-Keycloak profile and unsafe credential permissions fail before request',async t=>{
 const f=await fixture(t);if(!f)return;
 await assert.rejects(createOnlineIntrospector({...f.config,introspection:{...f.config.introspection,endpoint:'https://other.invalid/token'}}));
 await assert.rejects(createOnlineIntrospector({...f.config,providerProfile:'strict-v1'}));
 const {chmod}=await import('node:fs/promises');await chmod(f.credentialsPath,0o644);
 await assert.rejects(createOnlineIntrospector(f.config));
 assert.equal(f.count(),0);
});
test('bounded introspection response and actual TLS timeout fail closed without retries',async t=>{
 const f=await fixture(t);if(!f)return;
 const i=await createOnlineIntrospector(f.config);
 f.set({...f.claims,active:true,extra:'x'.repeat(20_000)});
 await assert.rejects(i.verify('Bearer a.b.c',f.claims));assert.equal(f.count(),1);
 f.set('timeout');const start=Date.now();
 await assert.rejects(i.verify('Bearer a.b.c',f.claims));
 assert.ok(Date.now()-start<6000);assert.equal(f.count(),2);
});
test('live credential permission drift latches online denial even when restored',async t=>{
 const f=await fixture(t);if(!f)return;
 const i=await createOnlineIntrospector(f.config);
 const {chmod}=await import('node:fs/promises');await chmod(f.credentialsPath,0o644);
 await assert.rejects(i.verify('Bearer a.b.c',f.claims));await chmod(f.credentialsPath,0o600);
 await assert.rejects(i.verify('Bearer a.b.c',f.claims));assert.equal(f.count(),0);
});
