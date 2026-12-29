import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,chmod} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import https from 'node:https';
import {sign} from 'node:crypto';
import {generateSigner,sha256,canonicalBytes} from '../packages/core/src/index.mjs';
import {initializeBrokerWorkspace} from '../packages/integrations/text/src/workflow.mjs';
import {initializePilotIdentity} from '../packages/integrations/pilot/src/service.mjs';
import {initializePilotAuditKey,createSnapshotSigner} from '../packages/integrations/pilot/src/snapshot-key.mjs';
import {validatePilotConfig} from '../packages/integrations/pilot/src/config.mjs';
import {SNAPSHOT_SIGNER} from '../packages/integrations/audit/src/snapshot-schema.mjs';
import {verifySignedSnapshot} from '../packages/integrations/audit/src/snapshot-verify.mjs';
import {identityFixture} from './helpers/pilot-issuer.mjs';
import {makeTestTLS} from './helpers/pilot-tls-fixture.mjs';
const keyName='agent-receipt-audit-snapshot';
const row={proposalRef:'a'.repeat(64),actionRef:'b'.repeat(64),receiptRef:'c'.repeat(64),overall:'VERIFIED',integrity:'VERIFIED',signatures:'VERIFIED',authorization:'VERIFIED',outcome:'VERIFIED',completeness:'VERIFIED',identityAttribution:'VERIFIED',grantState:'PRESENT_VALID',revocationAttribution:'NOT_CHECKED',ledger:'VERIFIED'};
async function fixture(t){
 const base=await mkdtemp(join(tmpdir(),'receipt-external-audit-'));t.after(()=>rm(base,{recursive:true,force:true}));
 const root=join(base,'run'),vault=join(base,'vault'),identityDir=join(base,'identity'),anchorDir=join(base,'anchor'),credentialDir=join(base,'credential');
 await initializeBrokerWorkspace(root,['README.md'],vault);await initializePilotIdentity(identityDir);await mkdir(anchorDir,{mode:0o700});await mkdir(credentialDir,{mode:0o700});
 const tls=await makeTestTLS(join(base,'tls')),other=await makeTestTLS(join(base,'wrong-tls'));
 const issuer=await identityFixture(),scope={issuerRef:sha256({issuer:issuer.options.issuer}),tenantRef:sha256({issuer:issuer.options.issuer,tenant:issuer.options.tenant})};
 const meta=JSON.parse(await readFile(join(root,'text-run.json'),'utf8'));scope.runRef=sha256({...scope,runId:meta.runId});
 const signer=generateSigner(SNAPSHOT_SIGNER),auditAnchorPath=join(anchorDir,'public.json'),tokenPath=join(credentialDir,'token');
 const anchor={profile:'agent-receipt.audit-anchor.v1',version:'1',signer:SNAPSHOT_SIGNER,publicKey:signer.publicKey,scope};
 await writeFile(auditAnchorPath,JSON.stringify(anchor),{mode:0o600});await writeFile(tokenPath,'hvs.synthetic-test-token',{mode:0o600});
 let mode='sign',requested=null,requests=0;
 const server=https.createServer({key:await readFile(tls.keyPath),cert:await readFile(tls.certPath),minVersion:'TLSv1.3'},async(req,res)=>{
  requests++; if(req.url!=='/v1/transit/sign/'+keyName||req.method!=='POST'||req.headers['x-vault-token']!=='hvs.synthetic-test-token'){res.writeHead(403);res.end();return;}
  const chunks=[];for await(const chunk of req)chunks.push(chunk);requested=JSON.parse(Buffer.concat(chunks).toString());
  if(mode==='redirect'){res.writeHead(302,{Location:'/v1/transit/sign/other'});res.end();return;}
  if(mode==='forbidden'){res.writeHead(403);res.end();return;}
  if(mode==='anchor-drift')await writeFile(auditAnchorPath,JSON.stringify({...anchor,publicKey:generateSigner(SNAPSHOT_SIGNER).publicKey}));
  const signingKey=mode==='wrong-key'?generateSigner(SNAPSHOT_SIGNER).privateKey:signer.privateKey;
  const signature=sign(null,Buffer.from(requested.input,'base64'),signingKey).toString('base64');
  res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({data:{signature:'vault:v'+(mode==='wrong-version'?2:1)+':'+signature}}));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
 const config={root,operatorKeyDir:vault,identityDir,...issuer.options,auditAnchorPath,transport:'http-dev',port:0,auditTransit:{mode:'openbao-transit-v1',url:'https://127.0.0.1:'+server.address().port,caPath:join(base,'tls','ca.crt'),tokenPath,keyVersion:1}};
 return {base,config,anchor,tokenPath,setMode:m=>mode=m,request:()=>requested,count:()=>requests,wrongCA:join(base,'wrong-tls','ca.crt')};
}
test('external audit signature signs canonical raw bytes and verifies the unchanged snapshot envelope',async t=>{
 const f=await fixture(t);assert.equal(validatePilotConfig(f.config),f.config);
 const signer=await createSnapshotSigner(f.config);const signed=await signer.signRows(Array(16).fill(row));
 assert.ok(canonicalBytes(signed.payload).length>4096);
 assert.equal(f.request().input,canonicalBytes(signed.payload).toString('base64'));assert.equal(f.request().key_version,1);assert.equal(f.request().prehashed,false);
 assert.equal((await verifySignedSnapshot(JSON.stringify(signed),JSON.stringify(f.anchor))).authenticated,true);
 await assert.rejects(readFile(join(f.config.identityDir,'audit-snapshot.pem')),e=>e.code==='ENOENT');
});
test('external errors, version/key substitution, redirects, wrong CA, insecure token and local init fail closed',async t=>{
 const f=await fixture(t);const signer=await createSnapshotSigner(f.config);
 for(const mode of ['wrong-key','wrong-version','redirect','forbidden']){f.setMode(mode);await assert.rejects(signer.signRows([row]));}
 assert.equal(f.count(),4);await assert.rejects(initializePilotAuditKey(f.config));
 const bad={...f.config,auditTransit:{...f.config.auditTransit,caPath:f.wrongCA}};await assert.rejects((await createSnapshotSigner(bad)).signRows([row]));
 await chmod(f.tokenPath,0o644);await assert.rejects(createSnapshotSigner(f.config));
 for(const url of ['http://127.0.0.1:8888','https://localhost:8888','https://127.0.0.1:8888/path','https://127.0.0.1:8888?x=1'])assert.throws(()=>validatePilotConfig({...f.config,auditTransit:{...f.config.auditTransit,url}}));
});

test('anchor drift while signing denies output and latches; internal signer rejects non-snapshot input before dispatch',async t=>{
 const f=await fixture(t);const signer=await createSnapshotSigner(f.config);
 const {createTransitAuditSigner}=await import('../packages/integrations/pilot/src/transit-audit.mjs');
 const raw=await createTransitAuditSigner(f.config,f.anchor.publicKey,f.anchor.scope);await assert.rejects(raw.signSnapshot({id:'arbitrary',message:'not a snapshot'}));assert.equal(f.count(),0);
 f.setMode('anchor-drift');await assert.rejects(signer.signRows([row]));assert.equal(f.count(),1);
 await writeFile(f.config.auditAnchorPath,JSON.stringify(f.anchor));f.setMode('sign');await assert.rejects(signer.signRows([row]));assert.equal(f.count(),1);
});
