import {randomUUID,createPublicKey} from 'node:crypto';
import {mkdir,realpath} from 'node:fs/promises';
import {join,isAbsolute,dirname,basename,relative,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {TextDecoder} from 'node:util';
import {performance} from 'node:perf_hooks';
import {generateSigner,sha256,STATUS,verifyRecord} from '../../../core/src/index.mjs';
import {TEXT_ROLES,APPROVAL_WINDOW_MS,validId,makeTextAction,makeTextPayload,makeTextPackage,verifyTextPackage} from '../../../core/src/text-profile.mjs';
import {makeGuard,jsonBytes} from '../../coding/src/files.mjs';
import {createRoleProvider} from './custody.mjs';
import {BROKER_MODE,validLedgerName,reserveBrokerApproval,requireBrokerReservation,checkBrokerRevocation,publishBrokerRevocation} from './broker-ledger.mjs';

export const MAX_TEXT_BYTES=16_384;
const MAX_TARGETS=16,MAX_PROPOSALS=32;
const MAX_PROPOSAL_BYTES=120_000;
const HEX=/^[0-9a-f]{64}$/;
const NOW=()=>new Date().toISOString();
const UTF8=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
const fixed=(...names)=>({allowName:name=>names.includes(name)});
const ROOT_NAMES=fixed('text-run.json','trusted-keys.json','proposal-lock.json','mutation-lock.json');
const PROPOSAL_NAMES=fixed('proposal.json','review.json','decision.json','approval.json','consumed.json','post-observed.json');
const no=error=>({overall:STATUS.NOT_CHECKED,error,nextStep:'request_fresh_proposal_and_human_approval'});
const fail=()=>{throw new Error('invalid_text_workspace_state');};
const ensure=ok=>{if(!ok)fail();};
const hash=b=>b===null?null:sha256(b);
function validName(name){return typeof name==='string'&&name.length<=85&&/^[A-Za-z0-9][A-Za-z0-9._-]*\.(md|txt)$/.test(name)&&! /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])\./i.test(name);}
function targetList(targets){return Array.isArray(targets)&&targets.length>0&&targets.length<=MAX_TARGETS&&targets.every(validName)&&new Set(targets.map(x=>x.toLowerCase())).size===targets.length;}
function validText(text){
  if(typeof text!=='string'||Buffer.byteLength(text)>MAX_TEXT_BYTES||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/u.test(text))return false;
  return UTF8.decode(Buffer.from(text))===text;
}
function decoded(bytes){if(bytes===null)return null;const t=UTF8.decode(bytes);ensure(validText(t));return t;}
function trustValid(trust){
  if(!trust||Object.keys(trust).length!==3)return false;
  try{
    const keys=Object.values(TEXT_ROLES).map(id=>{
      ensure(Object.hasOwn(trust,id));const raw=trust[id];
      ensure(typeof raw==='string'&&/^[A-Za-z0-9_-]+$/.test(raw)&&raw.length<=256);
      const key=createPublicKey({key:Buffer.from(raw,'base64url'),format:'der',type:'spki'});
      ensure(key.asymmetricKeyType==='ed25519'&&key.export({format:'der',type:'spki'}).toString('base64url')===raw);return raw;
    });return new Set(keys).size===3;
  }catch{return false;}
}
const receiptName=id=>`receipt-${id}.json`;
const validReceiptName=name=>/^receipt-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.json$/.test(name);
async function load(root){
  ensure(typeof root==='string'&&isAbsolute(root));
  const guard=await makeGuard(root,undefined,ROOT_NAMES),meta=await guard.json('text-run.json');
  ensure(meta&&validId(meta.runId)&&targetList(meta.targets)&&((Object.keys(meta).length===2&&!Object.hasOwn(meta,'custody'))||(Object.keys(meta).length===3&&meta.custody==='external-operator-v1'&&!Object.hasOwn(meta,'execution'))||(Object.keys(meta).length===4&&meta.custody==='external-operator-v1'&&meta.execution===BROKER_MODE&&process.platform==='linux')||(Object.keys(meta).length===5&&meta.custody==='external-operator-v1'&&meta.execution===BROKER_MODE&&meta.signerMode==='external-roles-v1'&&process.platform==='linux')));
  const trust=await guard.json('trusted-keys.json');ensure(trustValid(trust));
  const protectedMode=meta.custody==='external-operator-v1',brokerMode=meta.execution===BROKER_MODE,externalRoles=meta.signerMode==='external-roles-v1';
  const keys=await makeGuard(join(guard.root,'keys'),guard,fixed('principal.pem','agent.pem','observer.pem'));
  if(protectedMode)ensure(externalRoles?(await keys.list()).length===0:((await keys.list()).length===1&&(await keys.list()).includes('agent.pem')));
  return {guard,runId:meta.runId,targets:meta.targets,trust,protectedMode,brokerMode,externalRoles,
    ledger:brokerMode?await makeGuard(join(guard.root,'ledger'),guard,{allowName:validLedgerName}):null,
    workspace:await makeGuard(join(guard.root,'workspace'),guard,{allowName:n=>meta.targets.includes(n)}),
    keys,
    proposals:await makeGuard(join(guard.root,'proposals'),guard,{allowName:validId}),
    evidence:await makeGuard(join(guard.root,'evidence'),guard,{allowName:validReceiptName})};
}
function inside(base,path){const rel=relative(base,path);return rel===''||(rel!=='..'&&!rel.startsWith('..'+sep)&&!isAbsolute(rel));}
async function operatorProvider(state,opts={}){
  if(!state.protectedMode){ensure(!opts.operatorKeyDir);return createRoleProvider(state.keys,state.trust,['principal','observer']);}
  ensure(typeof opts.operatorKeyDir==='string'&&isAbsolute(opts.operatorKeyDir));
  const guard=await makeGuard(opts.operatorKeyDir,undefined,fixed('principal.pem','observer.pem','trusted-keys.json'));
  ensure(dirname(guard.root)===dirname(state.guard.root)&&guard.root!==state.guard.root);
  const names=(await guard.list()).sort();ensure(state.externalRoles?(names.length===1&&names[0]==='trusted-keys.json'):(names.length===3&&names[0]==='observer.pem'&&names[1]==='principal.pem'&&names[2]==='trusted-keys.json'));
  ensure(sha256(await guard.json('trusted-keys.json'))===sha256(state.trust));
  if(state.externalRoles){ensure(opts.externalRoleProvider);return opts.externalRoleProvider;}ensure(!opts.externalRoleProvider);return createRoleProvider(guard,state.trust,['principal','observer']);
}
async function proposal(state,id){
  ensure(validId(id));
  await state.proposals.check();
  const guard=await makeGuard(join(state.proposals.root,id),state.proposals,PROPOSAL_NAMES);
  const p=await guard.json('proposal.json',MAX_PROPOSAL_BYTES);
  ensure(p&&Object.keys(p).length===3&&state.targets.includes(p.filename)&&validText(p.text));
  const action=makeTextAction(state.runId,id,p.action?.operation,sha256(p.filename),p.action?.beforeHash,sha256(Buffer.from(p.text)));
  ensure(sha256(action)===sha256(p.action));
  return {guard,filename:p.filename,text:p.text,action,id};
}
async function preState(state,p){
  const bytes=await state.workspace.optional(p.filename,MAX_TEXT_BYTES);
  ensure(hash(bytes)===p.action.beforeHash);decoded(bytes);return bytes;
}
function reviewData(p,before){return {filename:p.filename,operation:p.action.operation,beforeText:decoded(before),afterText:p.text,action:p.action};}
const verify=(state,pkg)=>verifyTextPackage(pkg,{trustedKeys:state.trust});
const pkgFor=(p,approval,records)=>makeTextPackage(p.action,approval,records);
const summary=(r,id)=>({overall:r.overall,authorization:r.authorization.status,outcome:r.outcome.status,integrity:r.integrity,completeness:r.completeness,receipt:receiptName(id)});
async function lock(state,name){
  const token=Buffer.from(randomUUID());await state.guard.createExclusive(name,token,{durableDirectory:state.brokerMode});return token;
}
export async function initializeTextWorkspace(root,targets){
  return initialize(root,targets,null);
}
export async function initializeProtectedTextWorkspace(root,targets,operatorKeyDir){
  return initializeExternal(root,targets,operatorKeyDir,false);
}
export async function initializeBrokerWorkspace(root,targets,operatorKeyDir){
  ensure(process.platform==='linux');
  return initializeExternal(root,targets,operatorKeyDir,true);
}
export async function initializeExternalBrokerWorkspace(root,targets,operatorKeyDir,trust){
  ensure(process.platform==='linux'&&trustValid(trust));
  return initializeExternal(root,targets,operatorKeyDir,true,structuredClone(trust));
}
async function initializeExternal(root,targets,operatorKeyDir,brokerMode,externalTrust=null){
  ensure(typeof root==='string'&&isAbsolute(root)&&typeof operatorKeyDir==='string'&&isAbsolute(operatorKeyDir)&&targetList(targets));
  const parent=await realpath(dirname(root)),otherParent=await realpath(dirname(operatorKeyDir));
  ensure(parent===otherParent);
  const actualRoot=resolve(parent,basename(root)),vault=resolve(parent,basename(operatorKeyDir));
  const checkout=await realpath(fileURLToPath(new URL('../../../../',import.meta.url)));
  ensure(actualRoot!==vault&&!inside(checkout,actualRoot)&&!inside(checkout,vault));
  if(process.platform==='linux')for(const path of ['/usr','/proc','/dev','/lib','/lib64','/bin','/sys','/opt'])
    ensure(!inside(path,actualRoot)&&!inside(path,vault));
  return initialize(actualRoot,targets,vault,brokerMode,externalTrust);
}
async function initialize(root,targets,vault,brokerMode=false,externalTrust=null){
  ensure(typeof root==='string'&&isAbsolute(root)&&targetList(targets));
  await mkdir(root,{mode:0o700});
  const guard=await makeGuard(root,undefined,ROOT_NAMES);
  for(const name of ['workspace','keys','proposals','evidence',...(brokerMode?['ledger']:[])])await mkdir(join(guard.root,name),{mode:0o700});
  const keys=await makeGuard(join(guard.root,'keys'),guard,fixed('principal.pem','agent.pem','observer.pem')),trust=externalTrust??{};
  let operatorKeys=keys;
  if(vault){await mkdir(vault,{mode:0o700});operatorKeys=await makeGuard(vault,undefined,fixed('principal.pem','observer.pem','trusted-keys.json'));}
  if(!externalTrust)for(const [role,id] of Object.entries(TEXT_ROLES)){
    const k=generateSigner(id);trust[id]=k.publicKey;
    await (role==='agent'?keys:operatorKeys).createExclusive(`${role}.pem`,k.privateKey.export({format:'pem',type:'pkcs8'}));
  }
  const runId=randomUUID(),custody=vault?'external-operator-v1':null;
  if(vault)await operatorKeys.createExclusive('trusted-keys.json',jsonBytes(trust));
  await guard.createExclusive('trusted-keys.json',jsonBytes(trust));await guard.createExclusive('text-run.json',jsonBytes({runId,targets,...(custody?{custody}:{}),...(brokerMode?{execution:BROKER_MODE}:{}),...(externalTrust?{signerMode:'external-roles-v1'}:{})}));
  if(brokerMode){await keys.syncDirectory();await operatorKeys.syncDirectory();await guard.syncDirectory();await (await makeGuard(dirname(guard.root))).syncDirectory();}
  return {runId,targets,maxTextBytes:MAX_TEXT_BYTES,maxProposals:MAX_PROPOSALS,...(custody?{custody}:{}),...(brokerMode?{execution:BROKER_MODE}:{})};
}
export async function reviewTextProposal(root,id,opts={}){
  const state=await load(root),provider=await operatorProvider(state,opts),p=await proposal(state,id),before=await preState(state,p),preview=reviewData(p,before),reviewDigest=sha256(preview);
  const signed=await provider.sign('observer',makeTextPayload('before',p.action,{at:NOW(),observedHash:hash(before),reviewDigest}));
  await p.guard.createExclusive('review.json',jsonBytes(signed),{durableDirectory:state.brokerMode});
  return {proposalId:id,...preview,reviewDigest};
}
export async function approveTextProposal(root,id,reviewDigest,opts={}){
  const state=await load(root),provider=await operatorProvider(state,opts),p=await proposal(state,id),before=await preState(state,p);
  ensure(typeof reviewDigest==='string'&&HEX.test(reviewDigest)&&sha256(reviewData(p,before))===reviewDigest);
  const reviewed=await p.guard.json('review.json');
  const issuedAt=NOW(),expiresAt=new Date(Date.parse(issuedAt)+APPROVAL_WINDOW_MS).toISOString();
  const grant=await provider.sign('principal',makeTextPayload('approval',p.action,{issuedAt,expiresAt,beforeDigest:reviewed.digest,reviewDigest}));
  const r=verify(state,pkgFor(p,grant,[reviewed]));ensure(r.overall===STATUS.INDETERMINATE&&r.authorization.status===STATUS.VERIFIED);
  await p.guard.createExclusive('decision.json',jsonBytes({status:'approved',reviewDigest}),{durableDirectory:state.brokerMode});
  await p.guard.createExclusive('approval.json',jsonBytes(grant),{durableDirectory:state.brokerMode});return {status:'approved',proposalId:id,expiresAt,...(state.brokerMode?{approvalDigest:grant.digest}:{})};
}
export async function rejectTextProposal(root,id){
  const state=await load(root),p=await proposal(state,id);
  await p.guard.createExclusive('decision.json',jsonBytes({status:'rejected'}),{durableDirectory:state.brokerMode});return {status:'rejected',proposalId:id};
}
export async function revokeBrokerApproval(root,id,approvalDigest,opts={}){
  const state=await load(root);ensure(state.brokerMode);
  const provider=await operatorProvider(state,opts),p=await proposal(state,id);
  const approval=await p.guard.json('approval.json'),review=await p.guard.json('review.json'),decision=await p.guard.json('decision.json');
  const r=verify(state,pkgFor(p,approval,[review]));
  ensure(typeof approvalDigest==='string'&&HEX.test(approvalDigest)&&approval.digest===approvalDigest&&
    decision.status==='approved'&&decision.reviewDigest===approval.payload.reviewDigest&&
    r.overall===STATUS.INDETERMINATE&&r.authorization.status===STATUS.VERIFIED&&sha256(p.action)===sha256(approval.payload.action));
  const record=await provider.signBrokerRevocation(p.action,approval,NOW());
  // Independent CLI operator only; slot races consumption, not an editable flag.
  await publishBrokerRevocation(state.ledger,record,p.action,approval,state.trust);
  return {status:'revoked',proposalId:id,approvalDigest};
}
export async function createTextWriter(root){
  const state=await load(root);ensure(!state.brokerMode);return writerFor(state);
}
export async function createBrokerWriter(root,authoritativeTrustPath,{checkpoint=()=>{},externalRoleProvider=null}={}){
  const state=await load(root);ensure(state.brokerMode&&typeof authoritativeTrustPath==='string'&&isAbsolute(authoritativeTrustPath)&&basename(authoritativeTrustPath)==='trusted-keys.json');
  const vault=await makeGuard(dirname(authoritativeTrustPath),undefined,fixed('trusted-keys.json'));
  ensure(dirname(vault.root)===dirname(state.guard.root)&&vault.root!==state.guard.root&&sha256(await vault.json('trusted-keys.json'))===sha256(state.trust));
  const {currentTrust,...writer}=await writerFor(state,vault,checkpoint,externalRoleProvider);
  async function verifiedReceipt(id,snapshot=false){
    if(!validId(id))return no('invalid_proposal_id');
    if(!await currentTrust())return no('trust_anchor_changed');
    let p;
    try{
      p=await proposal(state,id);const pkg=await state.evidence.json(receiptName(id),1_000_000),r=verify(state,pkg);
      let ledger='NOT_CHECKED';
      if(r.overall!==STATUS.FAILED){
        ensure(sha256(p.action)===sha256(pkg.authorization.payload.action));
        await requireBrokerReservation(state.ledger,p.action,pkg.authorization);ledger='VERIFIED';
      }
      return {...summary(r,id),signatures:r.signatures,...(snapshot?{actionRef:sha256(p.action),receiptRef:sha256(pkg),ledger}: {})};
    }catch{return {...no('protected_receipt_or_ledger_unavailable'),...(snapshot&&p?{actionRef:sha256(p.action),receiptRef:null,ledger:'NOT_CHECKED'}:{})};}
  }
  return Object.freeze({...writer,verifyTextReceipt:id=>verifiedReceipt(id),snapshotTextReceipt:id=>verifiedReceipt(id,true),async listProposalIds(){ensure(await currentTrust());const ids=await state.proposals.list();ensure(ids.length<=MAX_PROPOSALS&&ids.every(validId));return ids.sort();}});
}
async function writerFor(state,authoritativeVault=null,checkpoint=()=>{},externalRoleProvider=null){
  let trustInvalidated=false;
  async function currentTrust(){
    if(!state.protectedMode)return true;
    if(trustInvalidated)return false;
    try{
      const expected=sha256(state.trust);
      ensure(sha256(await state.guard.json('trusted-keys.json'))===expected);
      if(authoritativeVault)ensure(sha256(await authoritativeVault.json('trusted-keys.json'))===expected);
      return true;
    }catch{trustInvalidated=true;return false;}
  }
  ensure(state.externalRoles?Boolean(externalRoleProvider):!externalRoleProvider);
  const agent=externalRoleProvider??createRoleProvider(state.keys,state.trust,['agent']);
  await agent.assertRole('agent');
  async function proposeTextChange(filename,operation,text,beforePersist=()=>{}){
    if(!await currentTrust())return no('trust_anchor_changed');
    if(!state.targets.includes(filename)||!['create','replace'].includes(operation)||!validText(text))return no('unsupported_text_proposal');
    let token,persistenceStarted=false;
    try{
      token=await lock(state,'proposal-lock.json');
      if((await state.proposals.list()).length>=MAX_PROPOSALS)return no('proposal_limit_reached');
      const before=await state.workspace.optional(filename,MAX_TEXT_BYTES);decoded(before);
      const id=randomUUID(),action=makeTextAction(state.runId,id,operation,sha256(filename),hash(before),sha256(Buffer.from(text)));
      await beforePersist({proposalId:id,actionDigest:sha256(action)});
      persistenceStarted=true;
      const dir=await state.proposals.createChild(id,{durableDirectory:state.brokerMode}),guard=await makeGuard(dir,state.proposals,PROPOSAL_NAMES);
      if(state.brokerMode)await checkpoint('proposal_directory_created_before_record');
      await guard.createExclusive('proposal.json',jsonBytes({filename,text,action}),{durableDirectory:state.brokerMode});
      return {status:'AWAITING_HUMAN_REVIEW',proposalId:id,operation,beforeHash:action.beforeHash,afterHash:action.afterHash};
    }catch{return no(persistenceStarted?'proposal_persistence_incomplete':'proposal_unavailable_or_precondition_invalid');}
    finally{if(token)await state.guard.release('proposal-lock.json',token,{durableDirectory:state.brokerMode}).catch(()=>{});}
  }
  async function applyApprovedTextChange(id){
    if(!validId(id))return no('invalid_proposal_id');
    let token,spent=false,writeStarted=false,completed=false,partialWritten=false,p,approval,review,executionAt;
    try{
      if(!await currentTrust())return no('trust_anchor_changed');
      p=await proposal(state,id);
      const decision=await p.guard.json('decision.json');
      if(decision.status!=='approved')return no('human_approval_required');
      approval=await p.guard.json('approval.json');review=await p.guard.json('review.json');
      const partial=pkgFor(p,approval,[review]),check=verify(state,partial);
      const t=Date.now(),monotonicStart=performance.now();
      if(check.overall!==STATUS.INDETERMINATE||check.authorization.status!==STATUS.VERIFIED||
        sha256(p.action)!==sha256(approval.payload.action)||decision.reviewDigest!==approval.payload.reviewDigest)return no('approval_invalid');
      // Reserve once immediately after validating the signed grant. Even a stale,
      // expired or busy attempt cannot revive if conditions change afterwards.
      try{if(state.brokerMode)await reserveBrokerApproval(state.ledger,p.action,approval);else await p.guard.createExclusive('consumed.json',jsonBytes({approvalId:id,approvalDigest:approval.digest}));spent=true;}
      catch{return no('approval_consumed_or_unavailable');}
      if(t<Date.parse(approval.payload.issuedAt)||t>Date.parse(approval.payload.expiresAt))return no('approval_invalid_or_expired');
      token=await lock(state,'mutation-lock.json');
      const before=await preState(state,p);
      if(sha256(reviewData(p,before))!==approval.payload.reviewDigest)return no('review_mismatch');
      await state.evidence.createExclusive(receiptName(id),jsonBytes(partial),{durableDirectory:state.brokerMode});partialWritten=true;
      const beforeMutation=async()=>{
      if(!await currentTrust())throw new Error('trust_anchor_changed');
      executionAt=NOW();
      const elapsed=performance.now()-monotonicStart,executionMs=Date.parse(executionAt);
      // One-use reservation stays consumed. Check wall bounds and monotonic
      // elapsed so a wall-clock rollback cannot extend a grant's window.
      if(executionMs<Date.parse(approval.payload.issuedAt)||executionMs<t||
        executionMs>Date.parse(approval.payload.expiresAt)||
        t+elapsed>Date.parse(approval.payload.expiresAt))throw new Error('clock_or_expiry_after_reservation');
      writeStarted=true;
      };
      const after=Buffer.from(p.text),atomic=state.brokerMode;
      if(atomic){
        if(p.action.operation==='create')await state.workspace.createTextAtomic(p.filename,after,MAX_TEXT_BYTES,{beforeRename:beforeMutation,checkpoint});
        else await state.workspace.replaceTextAtomic(p.filename,before,after,MAX_TEXT_BYTES,{beforeRename:beforeMutation,checkpoint});
      }
      else{
        await beforeMutation();
        if(p.action.operation==='create')await state.workspace.createExclusive(p.filename,after,{durableDirectory:state.brokerMode});
        else await state.workspace.replaceText(p.filename,before,after,MAX_TEXT_BYTES);
      }
      const seen=await state.workspace.read(p.filename,MAX_TEXT_BYTES);ensure(seen.equals(after));if(!atomic)completed=true;
      const execution=await agent.sign('agent',makeTextPayload('execution',p.action,{at:executionAt,approvalDigest:approval.digest,beforeDigest:review.digest,status:'applied',beforeHash:p.action.beforeHash,afterHash:p.action.afterHash}));
      const complete=pkgFor(p,approval,[review,execution]);
      if(atomic)await checkpoint('before_receipt_commit');
      await state.evidence.replaceFile(receiptName(id),jsonBytes(complete),{durableDirectory:state.brokerMode});
      if(atomic)await checkpoint('receipt_committed');
      completed=true;
      return summary(verify(state,complete),id);
    }catch{
      if(spent&&partialWritten&&writeStarted&&!completed&&executionAt&&!state.brokerMode){
        try{
          const failed=await agent.sign('agent',makeTextPayload('execution',p.action,{at:executionAt,approvalDigest:approval.digest,beforeDigest:review.digest,status:'failed',beforeHash:p.action.beforeHash,afterHash:null}));
          const pkg=pkgFor(p,approval,[review,failed]);await state.evidence.replaceFile(receiptName(id),jsonBytes(pkg),{durableDirectory:state.brokerMode});return {...summary(verify(state,pkg),id),nextStep:'request_fresh_workspace_and_human_approval'};
        }catch{/* Leave incomplete receipt, if present. */}
      }
      return no(spent?'reserved_attempt_incomplete':'approval_or_workspace_unavailable');
    }finally{
      if(token&&(!writeStarted||completed))await state.guard.release('mutation-lock.json',token,{durableDirectory:state.brokerMode}).catch(()=>{});
    }
  }
  return Object.freeze({proposeTextChange,applyApprovedTextChange,...(state.brokerMode?{currentTrust}:{})});
}
export async function observeTextAfter(root,id,opts={}){
  const state=await load(root),provider=await operatorProvider(state,opts),p=await proposal(state,id),name=receiptName(id),pkg=await state.evidence.json(name),r=verify(state,pkg);
  ensure(pkg.records.length===2&&r.overall===STATUS.INDETERMINATE&&r.authorization.status===STATUS.VERIFIED&&sha256(pkg.authorization.payload.action)===sha256(p.action));
  if(state.brokerMode)await requireBrokerReservation(state.ledger,p.action,pkg.authorization);
  const observedHash=hash(await state.workspace.optional(p.filename,MAX_TEXT_BYTES));
  const observed=await provider.sign('observer',makeTextPayload('after',p.action,{at:NOW(),executionDigest:pkg.records[1].digest,observedHash}));
  await p.guard.createExclusive('post-observed.json',jsonBytes({approvalId:id,executionDigest:pkg.records[1].digest}),{durableDirectory:state.brokerMode});
  const complete=pkgFor(p,pkg.authorization,[...pkg.records,observed]);await state.evidence.replaceFile(name,jsonBytes(complete),{durableDirectory:state.brokerMode});return summary(verify(state,complete),id);
}

// Read-only operator inspection. Never performs repair, clears a lock, signs an
// execution, or treats a matching post hash as proof that the broker wrote it.
export async function inspectBrokerReconciliation(root,id,opts={}){
  const state=await load(root);ensure(state.brokerMode);await operatorProvider(state,opts);
  const p=await proposal(state,id);
  let observedState='UNAVAILABLE';
  try{
    const target=await state.workspace.optional(p.filename,MAX_TEXT_BYTES),observedHash=hash(target);
    observedState=observedHash===p.action.beforeHash?'BEFORE':observedHash===p.action.afterHash?'AFTER':target===null?'ABSENT':'OTHER';
  }catch{/* Unsafe/inaccessible target, e.g. interrupted publication alias. No inference. */}
  const mutationLock=await state.guard.optional('mutation-lock.json',4096)===null?'ABSENT':'PRESENT';
  let reservation='ABSENT',receiptStatus='NOT_CHECKED';
  const marker=await state.ledger.optional(`consumed-${id}.json`,64_000);
  if(marker!==null){
    reservation='PRESENT_INVALID';
    try{
      const approval=await p.guard.json('approval.json');
      const record=await state.ledger.json(`consumed-${id}.json`);
      const reviewed=await p.guard.json('review.json'),check=verify(state,pkgFor(p,approval,[reviewed]));
      ensure(check.overall===STATUS.INDETERMINATE&&check.authorization.status===STATUS.VERIFIED&&sha256(p.action)===sha256(approval.payload.action));
      if(checkBrokerRevocation(record,p.action,approval,state.trust))reservation='REVOKED';
      else{await requireBrokerReservation(state.ledger,p.action,approval);reservation='PRESENT_VALID';}
    }catch{/* no inference */}
  }
  if(reservation==='PRESENT_VALID'){
    try{const pkg=await state.evidence.json(receiptName(id),1_000_000);ensure(sha256(p.action)===sha256(pkg.authorization.payload.action));await requireBrokerReservation(state.ledger,p.action,pkg.authorization);receiptStatus=verify(state,pkg).overall;}catch{/* no inference */}
  }
  return {observedState,reservation,mutationLock,receiptStatus,automaticRecovery:false,nextStep:'operator_reconcile_and_quarantine_uncertain_run'};
}

// Trusted service-side operator view, never an agent/MCP endpoint.
export async function inspectPilotBinding(root,id,opts={},includePreview=false){
 const state=await load(root);ensure(state.brokerMode);await operatorProvider(state,opts);
 const p=await proposal(state,id),actionDigest=sha256(p.action);
 const out={actionDigest,reviewDigest:null,approvalDigest:null,executionDigest:null,observationDigest:null,receiptDigest:null};
 const readOptional=async(guard,name)=>{
  const raw=await guard.optional(name,1_000_000);return raw===null?null:JSON.parse(raw.toString('utf8'));
 };
 const review=await readOptional(p.guard,'review.json');
 if(!review)return out;
 const expected=makeTextPayload('before',p.action,{at:review.payload.at,observedHash:p.action.beforeHash,reviewDigest:review.payload.reviewDigest});
 ensure(HEX.test(review.payload.reviewDigest)&&sha256(expected)===sha256(review.payload)&&review.signer===TEXT_ROLES.observer&&verifyRecord(review,state.trust).status===STATUS.VERIFIED);
 out.reviewDigest=review.payload.reviewDigest;
 if(includePreview){
  const before=await preState(state,p),preview=reviewData(p,before);
  ensure(sha256(preview)===out.reviewDigest);
  out.preview={beforeText:preview.beforeText,afterText:preview.afterText,filename:preview.filename,operation:preview.operation};
 }
 const approval=await readOptional(p.guard,'approval.json');
 if(!approval)return out;
 const check=verify(state,pkgFor(p,approval,[review]));
 ensure(check.overall===STATUS.INDETERMINATE&&check.authorization.status===STATUS.VERIFIED&&sha256(p.action)===sha256(approval.payload.action));
 out.approvalDigest=approval.digest;
 const pkg=await readOptional(state.evidence,receiptName(id));
 if(pkg){
  ensure(pkg.authorization.digest===approval.digest&&verify(state,pkg).integrity===STATUS.VERIFIED);
  await requireBrokerReservation(state.ledger,p.action,approval);
  out.executionDigest=pkg.records[1]?.digest??null;out.observationDigest=pkg.records[2]?.digest??null;out.receiptDigest=sha256(pkg);
 }
 return out;
}
