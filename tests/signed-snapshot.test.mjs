import test from 'node:test';
import assert from 'node:assert/strict';
import {generateSigner,signRecord} from '../packages/core/src/index.mjs';
import {SNAPSHOT_PROFILE,SNAPSHOT_VERSION,SNAPSHOT_SIGNER,markSnapshotRows,parseSnapshot,parseSnapshotAnchor} from '../packages/integrations/audit/src/snapshot-schema.mjs';
import {verifySignedSnapshot} from '../packages/integrations/audit/src/snapshot-verify.mjs';
const scope={issuerRef:'a'.repeat(64),tenantRef:'b'.repeat(64),runRef:'c'.repeat(64)};
const verified={proposalRef:'d'.repeat(64),actionRef:'e'.repeat(64),receiptRef:'f'.repeat(64),overall:'VERIFIED',integrity:'VERIFIED',signatures:'VERIFIED',authorization:'VERIFIED',outcome:'VERIFIED',completeness:'VERIFIED',identityAttribution:'VERIFIED',grantState:'PRESENT_VALID',revocationAttribution:'NOT_CHECKED',ledger:'VERIFIED'};
function fixture(rows=[verified]){
 const signer=generateSigner(SNAPSHOT_SIGNER),anchor={profile:'agent-receipt.audit-anchor.v1',version:'1',signer:SNAPSHOT_SIGNER,publicKey:signer.publicKey,scope};
 const payload={id:'12345678-1234-4234-8123-123456789012',profile:SNAPSHOT_PROFILE,version:SNAPSHOT_VERSION,generatedAt:new Date().toISOString(),scope,rows:markSnapshotRows(rows)};
 return {anchor,record:signRecord(payload,signer),signer};
}
test('strict signed redacted snapshot verifies only with independently pinned scope/key',async()=>{
 const f=fixture(),r=await verifySignedSnapshot(JSON.stringify(f.record),JSON.stringify(f.anchor));
 assert.equal(r.authenticated,true);assert.equal(r.payload.rows[0].pilotOverall,'VERIFIED');
 const wrong=fixture();await assert.rejects(verifySignedSnapshot(JSON.stringify(f.record),JSON.stringify(wrong.anchor)));
 const changed=structuredClone(f.anchor);changed.scope.tenantRef='0'.repeat(64);
 await assert.rejects(verifySignedSnapshot(JSON.stringify(f.record),JSON.stringify(changed)));
 const tampered=structuredClone(f.record);tampered.payload.rows[0].receiptRef='0'.repeat(64);
 await assert.rejects(verifySignedSnapshot(JSON.stringify(tampered),JSON.stringify(f.anchor)));
});
test('unknown fields, oversize, wrong scope and misleading statuses denied even if signed',async()=>{
 const f=fixture();
 for(const modify of [p=>p.private='raw',p=>p.rows[0].pilotOverall='FAILED',p=>p.rows[0].duplicate=true,p=>p.rows[0].ledger='NOT_CHECKED',p=>p.scope.tenantRef='0'.repeat(64)]){
  const payload=structuredClone(f.record.payload);modify(payload);
  await assert.rejects(verifySignedSnapshot(JSON.stringify(signRecord(payload,f.signer)),JSON.stringify(f.anchor)));
 }
 assert.throws(()=>parseSnapshot('x'.repeat(300000)));
 assert.throws(()=>parseSnapshotAnchor(JSON.stringify({...f.anchor,privateKey:'secret'})));
});
test('duplicate and conflicting rows explicitly marked; conflict cannot imply pilot verified',async()=>{
 const f=fixture([verified,verified,{...verified,receiptRef:'0'.repeat(64)}]);
 const payload=(await verifySignedSnapshot(JSON.stringify(f.record),JSON.stringify(f.anchor))).payload;
 assert.deepEqual(payload.rows.map(r=>[r.duplicate,r.conflict,r.pilotOverall]),[[true,true,'INDETERMINATE'],[true,true,'INDETERMINATE'],[false,true,'INDETERMINATE']]);
});
test('signed contradictory overall versus failed authorization and ledger states are rejected',async()=>{
 const f=fixture();
 for(const modify of [r=>{r.overall='INDETERMINATE';r.authorization='FAILED';r.identityAttribution='NOT_CHECKED';r.pilotOverall='INDETERMINATE';},r=>{r.ledger='FAILED';},r=>{r.overall='NOT_CHECKED';r.pilotOverall='NOT_CHECKED';r.identityAttribution='NOT_CHECKED';},r=>{r.signatures='FAILED';}]){
  const payload=structuredClone(f.record.payload);modify(payload.rows[0]);
  await assert.rejects(verifySignedSnapshot(JSON.stringify(signRecord(payload,f.signer)),JSON.stringify(f.anchor)));
 }
});
