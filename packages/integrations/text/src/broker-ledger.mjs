import {sha256,verifyRecord,STATUS} from '../../../core/src/index.mjs';
import {validId,TEXT_ROLES} from '../../../core/src/text-profile.mjs';
import {jsonBytes} from '../../coding/src/files.mjs';
export const BROKER_MODE='broker-ledger-v1';
export const ledgerName=id=>{
 if(!validId(id))throw new Error('invalid_reservation_id');
 return `consumed-${id}.json`;
};
export const validLedgerName=name=>/^consumed-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.json$/.test(name);
const hex=value=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value);
// Caller verifies grant cryptography and exact proposal before reserving.
// Protected root never exposed to the actor. Presence alone denies reuse;
// corrupt/partial existing marker is never repaired or removed automatically.
function binding(action,approval){
 if(process.platform!=='linux'||!validId(action?.runId)||!validId(action?.approvalId)||
   !hex(approval?.digest)||!hex(approval?.payload?.reviewDigest)||!hex(approval?.payload?.actionDigest)||
   sha256(action)!==approval.payload.actionDigest||sha256(action)!==sha256(approval.payload.action))
   throw new Error('invalid_broker_reservation');
 return {version:BROKER_MODE,runId:action.runId,proposalId:action.approvalId,approvalDigest:approval.digest,
   reviewDigest:approval.payload.reviewDigest,actionDigest:approval.payload.actionDigest};
}
export async function reserveBrokerApproval(ledger,action,approval){
 const record=binding(action,approval);
 await ledger.createExclusive(ledgerName(action.approvalId),jsonBytes(record),{durableDirectory:true});
 return record;
}

export async function requireBrokerReservation(ledger,action,approval){
 const expected=binding(action,approval);
 const recorded=await ledger.json(ledgerName(action.approvalId));
 if(sha256(recorded)!==sha256(expected))throw new Error('protected_ledger_mismatch');
 return true;
}

// Separate ledger event, never a text-application receipt or generic signing API.
export function makeBrokerRevocationPayload(action,approval,at){
 const bound=binding(action,approval),issued=Date.parse(approval.payload.issuedAt),time=Date.parse(at);
 if(typeof at!=='string'||!Number.isFinite(issued)||!Number.isFinite(time)||new Date(time).toISOString()!==at||time<issued)throw new Error('invalid_revocation_time');
 return {id:`${action.approvalId}:revocation`,profile:'agent-receipt.broker-revocation.v1',kind:'revocation',role:TEXT_ROLES.principal,at,binding:bound};
}
export function checkBrokerRevocation(record,action,approval,trust){
 try{
  return record&&Object.keys(record).sort().join(',')==='alg,digest,payload,signature,signer'&&
   record.signer===TEXT_ROLES.principal&&typeof record.signature==='string'&&record.signature.length===86&&
   Buffer.from(record.signature,'base64url').toString('base64url')===record.signature&&
   sha256(record.payload)===sha256(makeBrokerRevocationPayload(action,approval,record.payload.at))&&
   verifyRecord(record,trust).status===STATUS.VERIFIED;
 }catch{return false;}
}
export async function publishBrokerRevocation(ledger,record,action,approval,trust){
 if(!checkBrokerRevocation(record,action,approval,trust))throw new Error('invalid_revocation');
 // Same exact exclusive slot as reservation. One writer wins; interrupted
 // or malformed slot never becomes available again automatically.
 await ledger.createExclusive(ledgerName(action.approvalId),jsonBytes(record),{durableDirectory:true});
}
