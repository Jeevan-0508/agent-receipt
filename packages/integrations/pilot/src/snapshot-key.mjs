import {realpath,lstat} from 'node:fs/promises';
import {dirname,basename,isAbsolute} from 'node:path';
import {createPrivateKey,createPublicKey} from 'node:crypto';
import {generateSigner,sha256,signRecord} from '../../../core/src/index.mjs';
import {makeGuard,jsonBytes} from '../../coding/src/files.mjs';
import {parseSnapshotAnchor,parseSnapshot,SNAPSHOT_PROFILE,SNAPSHOT_VERSION,SNAPSHOT_SIGNER,markSnapshotRows} from '../../audit/src/snapshot-schema.mjs';
import {randomUUID} from 'node:crypto';
import {createPilotAuth} from './auth.mjs';
import {createTransitAuditSigner,validateAuditTransit} from './transit-audit.mjs';
const PRIVATE='audit-snapshot.pem';
async function locations(config){
 if(process.platform!=='linux'||process.getuid?.()===0||![config.root,config.operatorKeyDir,config.identityDir,config.auditAnchorPath].every(p=>typeof p==='string'&&isAbsolute(p)))throw new Error('invalid_audit_key_provision');
 const [root,vault,identityDir,anchorDir]=await Promise.all([config.root,config.operatorKeyDir,config.identityDir,dirname(config.auditAnchorPath)].map(p=>realpath(p)));
 if(new Set([root,vault,identityDir,anchorDir]).size!==4||![vault,identityDir,anchorDir].every(p=>dirname(p)===dirname(root)))throw new Error('separate_audit_anchor_required');
 const ids=await makeGuard(identityDir,undefined,{allowName:n=>n===PRIVATE||n==='attribution-public.json'});
 const anchor=await makeGuard(anchorDir,undefined,{allowName:n=>n===basename(config.auditAnchorPath)});
 const run=await makeGuard(root,undefined,{allowName:n=>n==='text-run.json'}),meta=await run.json('text-run.json');
 const keys=await makeGuard(vault,undefined,{allowName:n=>n==='trusted-keys.json'});
 if(meta.execution!=='broker-ledger-v1')throw new Error('protected_run_required');
 const issuerRef=sha256({issuer:config.issuer}),tenantRef=sha256({issuer:config.issuer,tenant:config.tenant}),runRef=sha256({issuerRef,tenantRef,runId:meta.runId});
 return {ids,anchor,anchorName:basename(config.auditAnchorPath),scope:{issuerRef,tenantRef,runRef},otherKeys:[...Object.values(await keys.json('trusted-keys.json')),...Object.values(await ids.json('attribution-public.json'))]};
}
export async function initializePilotAuditKey(config){
 createPilotAuth(config);validateAuditTransit(config);
 if(Object.hasOwn(config,'auditTransit'))throw new Error('external_audit_anchor_must_be_provisioned');
 const {ids,anchor,anchorName,scope}=await locations(config);
 const s=generateSigner(SNAPSHOT_SIGNER);
 // Check both provisions absent before creation; failure leaves a quarantined
 // partial key provision rather than overwriting either side.
 if(await ids.optional(PRIVATE,4096)!==null||await anchor.optional(anchorName,4096)!==null)throw new Error('audit_key_exists');
 await ids.createExclusive(PRIVATE,s.privateKey.export({format:'pem',type:'pkcs8'}),{durableDirectory:true});
 await anchor.createExclusive(anchorName,jsonBytes({profile:'agent-receipt.audit-anchor.v1',version:SNAPSHOT_VERSION,signer:SNAPSHOT_SIGNER,publicKey:s.publicKey,scope}),{durableDirectory:true});
}
export async function createSnapshotSigner(config){
 const {ids,anchor,anchorName,scope,otherKeys}=await locations(config);
 validateAuditTransit(config);
 const expected=parseSnapshotAnchor((await anchor.read(anchorName,4096)).toString('utf8'));
 if(sha256(expected.scope)!==sha256(scope)||otherKeys.includes(expected.publicKey))throw new Error('audit_trust_mismatch');
 const publicKey=createPublicKey({key:Buffer.from(expected.publicKey,'base64url'),format:'der',type:'spki'});
 if(publicKey.asymmetricKeyType!=='ed25519'||publicKey.export({format:'der',type:'spki'}).toString('base64url')!==expected.publicKey)throw new Error('audit_trust_mismatch');
 let external=null,privateKey=null;
 if(Object.hasOwn(config,'auditTransit')){
  if(await ids.optional(PRIVATE,4096)!==null)throw new Error('external_audit_local_key_forbidden');
  external=await createTransitAuditSigner(config,expected.publicKey,scope);
 }else{
  const st=await lstat(ids.root+'/'+PRIVATE);
  if(!st.isFile()||st.uid!==process.getuid()||(st.mode&0o077)!==0)throw new Error('invalid_audit_key_permissions');
  privateKey=createPrivateKey(await ids.read(PRIVATE,4096));
  if(privateKey.asymmetricKeyType!=='ed25519'||expected.publicKey!==createPublicKey(privateKey).export({format:'der',type:'spki'}).toString('base64url'))throw new Error('audit_trust_mismatch');
 }
 const anchorDigest=sha256(expected);let invalidated=false;
 async function currentAnchor(){
  if(invalidated)throw new Error('audit_trust_changed');
  try{const current=parseSnapshotAnchor((await anchor.read(anchorName,4096)).toString('utf8'));if(sha256(current)!==anchorDigest)throw new Error();}
  catch{invalidated=true;throw new Error('audit_trust_changed');}
 }
 return Object.freeze({scope,async preflight(){await currentAnchor();if(external)await external.preflight();await currentAnchor();return true;},async signRows(rows){
  await currentAnchor();
  const payload={id:randomUUID(),profile:SNAPSHOT_PROFILE,version:SNAPSHOT_VERSION,generatedAt:new Date().toISOString(),scope,rows:markSnapshotRows(rows)};
  const e=external?await external.signSnapshot(payload):signRecord(payload,{id:SNAPSHOT_SIGNER,privateKey});
  if(external)await currentAnchor();
  parseSnapshot(JSON.stringify(e));return e;
 }});
}
