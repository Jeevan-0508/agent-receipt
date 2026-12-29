import { createPublicKey } from 'node:crypto';
import { sha256, verifyRecord, STATUS, MAX_PACKAGE_BYTES } from './index.mjs';

export const TEXT_PROFILE = 'agent-receipt.text-workspace.v1';
export const TEXT_VERSION = '0.1.0';
export const TEXT_ROLES = Object.freeze({ principal:'text-workspace-principal', agent:'text-workspace-agent', observer:'text-workspace-observer' });
export const APPROVAL_WINDOW_MS = 600_000;
const HEX = /^[0-9a-f]{64}$/;
export const validId = id => typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id);
const same = (a,b) => sha256(a)===sha256(b);
function exact(obj,keys) { return obj!==null && typeof obj==='object' && !Array.isArray(obj) && Object.keys(obj).length===keys.length && keys.every(key=>Object.hasOwn(obj,key)); }
function timestamp(s) {
  if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(s)) return NaN;
  const n=Date.parse(s);return Number.isFinite(n)&&new Date(n).toISOString()===s?n:NaN;
}
export function makeTextAction(runId,approvalId,operation,targetHash,beforeHash,afterHash) {
  const validHash=value=>typeof value==='string'&&HEX.test(value);
  if(!validId(runId)||!validId(approvalId)||runId===approvalId||!['create','replace'].includes(operation)||
    !validHash(targetHash)||!validHash(afterHash)||(operation==='create'?beforeHash!==null:!validHash(beforeHash))||
    beforeHash===afterHash) throw new Error('invalid_text_action_scope');
  return Object.freeze({type:'text.workspace-change',runId,approvalId,operation,targetHash,beforeHash,afterHash});
}
const roleFor = Object.freeze({before:'observer',approval:'principal',execution:'agent',after:'observer'});
export function makeTextPayload(kind,action,fields) {
  if(!Object.hasOwn(roleFor,kind)) throw new Error('invalid_record_kind');
  return {...fields,id:`${action.approvalId}:${kind}`,kind,profile:TEXT_PROFILE,version:TEXT_VERSION,runId:action.runId,approvalId:action.approvalId,role:TEXT_ROLES[roleFor[kind]],actionDigest:sha256(action),...(kind==='approval'?{action}: {})};
}
export function makeTextPackage(action,approval,records) {
  return {manifest:{profile:TEXT_PROFILE,version:TEXT_VERSION,packageId:`${action.runId}:${action.approvalId}`,recordCount:records.length,createdAt:approval.payload.issuedAt},authorization:approval,records};
}
function verifiedPublicKeys(trustedKeys) {
  const keys=Object.values(TEXT_ROLES).map(id=>{
    if(!trustedKeys||!Object.hasOwn(trustedKeys,id)) throw new Error('missing_role_key');
    const raw=trustedKeys[id];
    if(typeof raw!=='string'||raw.length>256||!/^[A-Za-z0-9_-]+$/.test(raw)) throw new Error('invalid_role_key');
    const der=Buffer.from(raw,'base64url');
    if(der.toString('base64url')!==raw) throw new Error('invalid_role_key');
    const key=createPublicKey({key:der,format:'der',type:'spki'});
    if(key.asymmetricKeyType!=='ed25519'||!key.export({format:'der',type:'spki'}).equals(der)) throw new Error('invalid_role_key');
    return raw;
  });
  return new Set(keys).size===keys.length;
}
const BASE_FIELDS=['id','kind','profile','version','runId','approvalId','role','actionDigest'];
const KIND_FIELDS={
  before:['at','observedHash','reviewDigest'],approval:['issuedAt','expiresAt','beforeDigest','reviewDigest','action'],
  execution:['at','approvalDigest','beforeDigest','status','beforeHash','afterHash'],
  after:['at','executionDigest','observedHash']
};
function validRecord(record,kind,action,trust) {
  if(!exact(record,['payload','signer','alg','signature','digest'])||!exact(record.payload,[...BASE_FIELDS,...KIND_FIELDS[kind]]))return false;
  const p=record.payload;
  if(p.kind!==kind||p.id!==`${action.approvalId}:${kind}`||p.profile!==TEXT_PROFILE||p.version!==TEXT_VERSION||
    p.runId!==action.runId||p.approvalId!==action.approvalId||p.role!==TEXT_ROLES[roleFor[kind]]||record.signer!==p.role||
    p.actionDigest!==sha256(action)||!/^[A-Za-z0-9_-]+$/.test(record.signature)||record.signature.length!==86||
    Buffer.from(record.signature,'base64url').toString('base64url')!==record.signature)return false;
  return verifyRecord(record,trust).status===STATUS.VERIFIED;
}
function response(integrity,auth,outcome,completeness,code) {
  const statuses=[integrity,auth,outcome,completeness];
  const overall=statuses.includes(STATUS.FAILED)?STATUS.FAILED:statuses.every(s=>s===STATUS.VERIFIED)?STATUS.VERIFIED:STATUS.INDETERMINATE;
  return {overall,integrity,signatures:integrity,authorization:{status:auth,findings:[{code,status:auth}]},outcome:{status:outcome},completeness,recordResults:[]};
}
const {VERIFIED:V,FAILED:F,INDETERMINATE:I,NOT_CHECKED:N}=STATUS;
const invalid=(code)=>response(F,F,N,F,code);
export function verifyTextPackage(pkg,{trustedKeys}={}) {
  try {
    if(Buffer.byteLength(JSON.stringify(pkg))>MAX_PACKAGE_BYTES||!exact(pkg,['manifest','authorization','records'])||
      !exact(pkg.manifest,['profile','version','packageId','recordCount','createdAt'])||pkg.manifest.profile!==TEXT_PROFILE||
      pkg.manifest.version!==TEXT_VERSION||!Array.isArray(pkg.records)||pkg.records.length<1||pkg.records.length>3||
      pkg.manifest.recordCount!==pkg.records.length||!verifiedPublicKeys(trustedKeys))return invalid('text-package-invalid');
    const grant=pkg.authorization,a=grant?.payload?.action,action=makeTextAction(a?.runId,a?.approvalId,a?.operation,a?.targetHash,a?.beforeHash,a?.afterHash);
    if(!same(action,grant.payload.action)||pkg.manifest.packageId!==`${action.runId}:${action.approvalId}`||
      pkg.manifest.createdAt!==grant.payload.issuedAt||!validRecord(grant,'approval',action,trustedKeys))return invalid('text-approval-invalid');
    const [before,execution,after]=pkg.records;
    if(!validRecord(before,'before',action,trustedKeys)||grant.payload.beforeDigest!==before.digest||typeof grant.payload.reviewDigest!=='string'||!HEX.test(grant.payload.reviewDigest)||before.payload.reviewDigest!==grant.payload.reviewDigest||
      (pkg.records.length>=2&&!validRecord(execution,'execution',action,trustedKeys))||
      (pkg.records.length===3&&!validRecord(after,'after',action,trustedKeys)))return invalid('text-record-invalid');
    const issued=timestamp(grant.payload.issuedAt),expires=timestamp(grant.payload.expiresAt),pre=timestamp(before.payload.at);
    if(!Number.isFinite(pre)||!Number.isFinite(issued)||!Number.isFinite(expires)||expires-issued!==APPROVAL_WINDOW_MS||
      pre>issued||issued-pre>APPROVAL_WINDOW_MS||before.payload.observedHash!==action.beforeHash)
      return response(V,F,N,F,'text-approval-scope-invalid');
    if(!execution)return response(V,V,I,I,'text-execution-missing');
    const e=execution.payload,executionAt=timestamp(e.at);
    if(!Number.isFinite(executionAt)||executionAt<issued||executionAt>expires||
      e.approvalDigest!==grant.digest||e.beforeDigest!==before.digest||e.beforeHash!==action.beforeHash)
      return response(V,F,N,F,'text-execution-not-authorized');
    if(e.status==='failed'&&e.afterHash===null&&!after)return response(V,V,F,I,'text-execution-failed');
    if(e.status!=='applied'||!HEX.test(e.afterHash)||e.afterHash!==action.afterHash)return response(V,V,F,F,'text-execution-output-invalid');
    if(!after)return response(V,V,I,I,'text-observer-missing');
    const observed=after.payload,post=timestamp(observed.at);
    if(!Number.isFinite(post)||post<executionAt||observed.executionDigest!==execution.digest||observed.observedHash!==action.afterHash)
      return response(V,V,F,F,'text-observation-mismatch');
    return response(V,V,V,V,'text-evidence-bound');
  } catch { return invalid('text-package-invalid'); }
}
