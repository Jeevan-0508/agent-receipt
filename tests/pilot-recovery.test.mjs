import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm,writeFile,readFile,readdir,stat,chmod} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {generateSigner,signRecord} from '../packages/core/src/index.mjs';
import {markSnapshotRows,SNAPSHOT_PROFILE,SNAPSHOT_VERSION,SNAPSHOT_SIGNER} from '../packages/integrations/audit/src/snapshot-schema.mjs';
import {identityFixture} from './helpers/pilot-issuer.mjs';
import {recoverPilotHistory} from '../packages/integrations/pilot/src/recovery.mjs';
import {startPilotServer} from '../packages/integrations/pilot/src/service.mjs';
async function fixture(t){
 if(process.platform!=='linux'||process.getuid?.()===0){t.skip('non-root Linux pilot recovery');return null;}
 const base=await mkdtemp(join(tmpdir(),'receipt-recover-'));t.after(async()=>{await chmod(join(base,'history'),0o700).catch(()=>{});await rm(base,{recursive:true,force:true});});
 const {options,token}=await identityFixture();
 const fresh={...options,root:join(base,'new-run'),operatorKeyDir:join(base,'new-vault'),identityDir:join(base,'new-identity'),auditAnchorPath:join(base,'new-anchor','public.json'),port:0,transport:'http-dev'};
 const scope={issuerRef:'a'.repeat(64),tenantRef:'b'.repeat(64),runRef:'c'.repeat(64)},signer=generateSigner(SNAPSHOT_SIGNER);
 const anchor={profile:'agent-receipt.audit-anchor.v1',version:'1',signer:SNAPSHOT_SIGNER,publicKey:signer.publicKey,scope};
 const row={proposalRef:'d'.repeat(64),actionRef:'e'.repeat(64),receiptRef:'f'.repeat(64),overall:'VERIFIED',integrity:'VERIFIED',signatures:'VERIFIED',authorization:'VERIFIED',outcome:'VERIFIED',completeness:'VERIFIED',identityAttribution:'VERIFIED',grantState:'PRESENT_VALID',revocationAttribution:'NOT_CHECKED',ledger:'VERIFIED'};
 const snapshot=signRecord({id:'12345678-1234-4234-8123-123456789012',profile:SNAPSHOT_PROFILE,version:SNAPSHOT_VERSION,generatedAt:new Date().toISOString(),scope,rows:markSnapshotRows([row])},signer);
 return {base,fresh,token,archiveDir:join(base,'history'),snapshotText:JSON.stringify(snapshot),anchorText:JSON.stringify(anchor)};
}
test('verified historical redacted snapshot restored read-only, fresh run key/scope and no old active ledger or proposals',async t=>{
 const f=await fixture(t);if(!f)return;
 const result=await recoverPilotHistory({...f,targets:['README.md']});
 assert.equal(result.archived,true);assert.equal(result.newRun,true);
 assert.equal((await stat(f.archiveDir)).mode&0o222,0);
 assert.equal(await readFile(join(f.archiveDir,'historical-snapshot.json'),'utf8'),f.snapshotText);
 assert.deepEqual((await readdir(f.archiveDir)).sort(),['historical-manifest.json','historical-snapshot.json']);
 assert.deepEqual(await readdir(join(f.fresh.root,'ledger')),[]);assert.deepEqual(await readdir(join(f.fresh.root,'proposals')),[]);
 const freshAnchor=JSON.parse(await readFile(f.fresh.auditAnchorPath,'utf8')),oldAnchor=JSON.parse(f.anchorText);
 assert.notEqual(freshAnchor.scope.runRef,oldAnchor.scope.runRef);assert.notEqual(freshAnchor.publicKey,oldAnchor.publicKey);
 const service=await startPilotServer(f.fresh);t.after(()=>service.close());
 const r=await fetch(service.url+'/v1/apply',{method:'POST',headers:{Authorization:'Bearer '+await f.token('agent'),'Content-Type':'application/json'},body:JSON.stringify({proposalId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'})});
 assert.equal(r.status,409);
 await assert.rejects(recoverPilotHistory({...f,targets:['README.md']}));
});
test('tampered history fails before creating archive or writable new provision',async t=>{
 const f=await fixture(t);if(!f)return;
 const record=JSON.parse(f.snapshotText);record.payload.rows[0].receiptRef='0'.repeat(64);
 await assert.rejects(recoverPilotHistory({...f,snapshotText:JSON.stringify(record),targets:['README.md']}));
 await assert.rejects(stat(f.archiveDir));await assert.rejects(stat(f.fresh.root));
});
test('external audit custody requires independent fresh-run provisioning; legacy recovery creates no partial state',async t=>{
 const f=await fixture(t);if(!f)return;
 const fresh={...f.fresh,auditTransit:{mode:'openbao-transit-v1',url:'https://127.0.0.1:8200',caPath:join(f.base,'ca.pem'),tokenPath:join(f.base,'private','token'),keyVersion:1}};
 await assert.rejects(recoverPilotHistory({...f,fresh,targets:['README.md']}));
 await assert.rejects(stat(f.archiveDir),e=>e.code==='ENOENT');await assert.rejects(stat(f.fresh.root),e=>e.code==='ENOENT');
});
