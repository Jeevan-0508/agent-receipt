import { randomUUID, createPrivateKey, createPublicKey } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join, isAbsolute } from 'node:path';
import { generateSigner, signRecord, sha256, verifyRecord, STATUS } from '../../../core/src/index.mjs';
import { ROLES, BEFORE, AFTER, APPROVAL_WINDOW_MS, validId, makeAction, makePayload, makePackage, verifyCodingPackage } from '../../../core/src/coding-profile.mjs';
import { makeGuard, jsonBytes } from './files.mjs';

const RECEIPT='receipt.json';
const now=()=>new Date().toISOString();
const no=error=>({overall:STATUS.NOT_CHECKED,error});
function assert(ok){if(!ok)throw new Error('invalid_coding_preview_state');}
function summary(r){return {overall:r.overall,authorization:r.authorization.status,outcome:r.outcome.status,integrity:r.integrity,completeness:r.completeness,receipt:RECEIPT};}
function trustValid(trust){
  if(!trust||Object.keys(trust).length!==3)return false;
  try{
    const keys=Object.values(ROLES).map(id=>{
      assert(Object.hasOwn(trust,id));const encoded=trust[id];
      assert(typeof encoded==='string'&&encoded.length<=256&&/^[A-Za-z0-9_-]+$/.test(encoded));
      const key=createPublicKey({key:Buffer.from(encoded,'base64url'),format:'der',type:'spki'});
      assert(key.asymmetricKeyType==='ed25519'&&key.export({format:'der',type:'spki'}).toString('base64url')===encoded);return encoded;
    });
    return new Set(keys).size===3;
  }catch{return false;}
}
async function load(root){
  assert(typeof root==='string'&&isAbsolute(root));
  const guard=await makeGuard(root),meta=await guard.json('run.json');
  assert(Object.keys(meta).length===2&&validId(meta.runId)&&validId(meta.approvalId));
  const action=makeAction(meta.runId,meta.approvalId);
  const trust=await guard.json('trusted-keys.json');
  assert(trustValid(trust));
  const workspace=await makeGuard(join(guard.root,'workspace'),guard),keys=await makeGuard(join(guard.root,'keys'),guard),evidence=await makeGuard(join(guard.root,'evidence'),guard);
  return {guard,action,trust,workspace,keys,evidence};
}
async function roleSigner(state,role){
  const privateKey=createPrivateKey(await state.keys.read(`${role}.pem`,4096));
  const id=ROLES[role],publicKey=createPublicKey(privateKey).export({format:'der',type:'spki'}).toString('base64url');
  assert(privateKey.asymmetricKeyType==='ed25519'&&publicKey===state.trust[id]);
  return {id,publicKey,privateKey};
}
const packageFor=(state,approval,records)=>makePackage(state.action,approval,records);
const verify=(state,pkg)=>verifyCodingPackage(pkg,{trustedKeys:state.trust});
async function exactBefore(state){return (await state.workspace.read('README.md',4096)).equals(Buffer.from(BEFORE));}
export async function initializeRun(root) {
  assert(typeof root==='string'&&isAbsolute(root));
  // An existing directory is never converted into a fixture.
  await mkdir(root,{mode:0o700});
  const guard=await makeGuard(root);
  for(const name of ['workspace','keys','evidence'])await mkdir(join(guard.root,name),{mode:0o700});
  const keys=await makeGuard(join(guard.root,'keys'),guard),workspace=await makeGuard(join(guard.root,'workspace'),guard);
  const runId=randomUUID(),approvalId=randomUUID(),action=makeAction(runId,approvalId);
  const trust=Object.create(null);
  for(const [role,id] of Object.entries(ROLES)){
    const signer=generateSigner(id);trust[id]=signer.publicKey;
    await keys.createExclusive(`${role}.pem`,signer.privateKey.export({format:'pem',type:'pkcs8'}));
  }
  await workspace.createExclusive('README.md',Buffer.from(BEFORE));
  await guard.createExclusive('trusted-keys.json',jsonBytes(trust));
  await guard.createExclusive('run.json',jsonBytes({runId,approvalId}));
  return {runId,approvalId,target:action.target,beforeHash:action.beforeHash,afterHash:action.afterHash,approvalWindowSeconds:600};
}
export async function observeBefore(root){
  const state=await load(root);
  const actualHash=sha256(await state.workspace.read('README.md',4096));
  assert(actualHash===state.action.beforeHash);
  const signed=signRecord(makePayload('before',state.action,{at:now(),observedHash:actualHash}),await roleSigner(state,'observer'));
  await state.guard.createExclusive('before.json',jsonBytes(signed));
  return {status:'observed',approvalId:state.action.approvalId};
}
export async function approveRun(root,approvalId){
  const state=await load(root);
  assert(validId(approvalId)&&approvalId===state.action.approvalId&&await exactBefore(state));
  const before=await state.guard.json('before.json');
  const issuedAt=now(),expiresAt=new Date(Date.parse(issuedAt)+APPROVAL_WINDOW_MS).toISOString();
  const grant=signRecord(makePayload('approval',state.action,{issuedAt,expiresAt,beforeDigest:before.digest}),await roleSigner(state,'principal'));
  const check=verify(state,packageFor(state,grant,[before]));
  assert(check.overall===STATUS.INDETERMINATE&&check.authorization.status===STATUS.VERIFIED);
  await state.guard.createExclusive('approval.json',jsonBytes(grant));
  return {status:'approved',approvalId,expiresAt};
}
export async function createCodingWriter(root){
  const state=await load(root),signer=await roleSigner(state,'agent');
  async function applyApprovedChange(approvalId){
    if(!validId(approvalId)||approvalId!==state.action.approvalId)return no('approval_id_invalid');
    let approval,before,spent=false,preliminary=false,writeCompleted=false,executionAt;
    try{
      // Fixed configured trust and directories are retained for this server process.
      approval=await state.guard.json('approval.json');before=await state.guard.json('before.json');
      const partial=packageFor(state,approval,[before]),preflight=verify(state,partial);
      const current=Date.now();
      if(preflight.overall!==STATUS.INDETERMINATE||preflight.authorization.status!==STATUS.VERIFIED||
        current<Date.parse(approval.payload.issuedAt)||current>Date.parse(approval.payload.expiresAt))return no('approval_invalid_or_expired');
      if(!await exactBefore(state))return no('fixture_before_mismatch');
      try{await state.guard.createExclusive('consumed.json',jsonBytes({approvalId,approvalDigest:approval.digest}));spent=true;}
      catch{return no('approval_consumed_or_unavailable');}
      await state.evidence.createExclusive(RECEIPT,jsonBytes(partial));preliminary=true;
      executionAt=now();
      if(Date.parse(executionAt)>Date.parse(approval.payload.expiresAt))return no('approval_expired_after_reservation');
      await state.workspace.replaceReadme(Buffer.from(BEFORE),Buffer.from(AFTER));writeCompleted=true;
      const execution=signRecord(makePayload('execution',state.action,{at:executionAt,approvalDigest:approval.digest,beforeDigest:before.digest,status:'applied',beforeHash:state.action.beforeHash,afterHash:state.action.afterHash}),signer);
      const pkg=packageFor(state,approval,[before,execution]);
      await state.evidence.replaceReceipt(jsonBytes(pkg));
      return summary(verify(state,pkg));
    }catch{
      // No automatic rollback or retry on a consumed approval. Do not claim a write never occurred.
      if(spent&&preliminary&&!writeCompleted&&executionAt&&Date.parse(executionAt)<=Date.parse(approval.payload.expiresAt)){
        try{
          const failed=signRecord(makePayload('execution',state.action,{at:executionAt,approvalDigest:approval.digest,beforeDigest:before.digest,status:'failed',beforeHash:state.action.beforeHash,afterHash:null}),signer);
          const pkg=packageFor(state,approval,[before,failed]);await state.evidence.replaceReceipt(jsonBytes(pkg));return summary(verify(state,pkg));
        }catch{/* Leave incomplete receipt, if present. */}
      }
      return no(spent?'reserved_attempt_incomplete':'approval_or_fixture_unavailable');
    }
  }
  return Object.freeze({applyApprovedChange});
}
export async function observeAfter(root){
  const state=await load(root);
  const pkg=await state.evidence.json(RECEIPT);
  const result=verify(state,pkg);
  assert(pkg.authorization.payload.action.runId===state.action.runId&&pkg.authorization.payload.action.approvalId===state.action.approvalId&&
    pkg.records.length===2&&result.overall===STATUS.INDETERMINATE&&result.authorization.status===STATUS.VERIFIED);
  const actualHash=sha256(await state.workspace.read('README.md',4096));
  const signed=signRecord(makePayload('after',state.action,{at:now(),executionDigest:pkg.records[1].digest,observedHash:actualHash}),await roleSigner(state,'observer'));
  await state.guard.createExclusive('post-observed.json',jsonBytes({approvalId:state.action.approvalId,executionDigest:pkg.records[1].digest}));
  const complete=packageFor(state,pkg.authorization,[...pkg.records,signed]);
  await state.evidence.replaceReceipt(jsonBytes(complete));
  return summary(verify(state,complete));
}
