import {realpath} from 'node:fs/promises';
import {createPublicKey} from 'node:crypto';
import {TEXT_PROFILE,TEXT_VERSION,TEXT_ROLES} from '../../../core/src/text-profile.mjs';
import {makeBrokerRevocationPayload} from '../../text/src/broker-ledger.mjs';
import {createFixedTransitSigner,validateAuditTransit,readTransitCredential} from './transit-audit.mjs';
const roles=['agent','attribution','observer','principal'];
const kinds={agent:['execution'],observer:['before','after'],principal:['approval']};
const denied=()=>{throw new Error('external_role_signing_unavailable');};
export function validateRoleTransit(config){
 if(!Object.hasOwn(config,'roleTransit'))return;
 const c=config.roleTransit;if(!c||Object.keys(c).sort().join(',')!==roles.join(',')||!config.auditTransit||config.transport!=='https')denied();
 for(const role of roles){validateAuditTransit({...config,auditTransit:c[role]});if(c[role].url!==config.auditTransit.url||c[role].caPath!==config.auditTransit.caPath)denied();}
 if(new Set([...roles.map(r=>c[r].tokenPath),config.auditTransit.tokenPath]).size!==5)denied();
}
export async function createExternalRoleProviders(config,trust,attributionKey){
 validateRoleTransit(config);if(!config.roleTransit)denied();
 const paths=await Promise.all([...roles.map(r=>config.roleTransit[r].tokenPath),config.auditTransit.tokenPath].map(path=>realpath(path)));if(new Set(paths).size!==5)denied();
 const credentials=await Promise.all([...roles.map(r=>config.roleTransit[r]),config.auditTransit].map(c=>readTransitCredential(config,c)));if(new Set(credentials).size!==5)denied();
 const signers={};for(const role of roles){const id=role==='attribution'?'pilot-attribution':TEXT_ROLES[role],key=role==='attribution'?attributionKey:trust[id];
  const parsed=createPublicKey({key:Buffer.from(key,'base64url'),format:'der',type:'spki'});if(parsed.asymmetricKeyType!=='ed25519'||parsed.export({format:'der',type:'spki'}).toString('base64url')!==key)denied();
  signers[role]=await createFixedTransitSigner(config,config.roleTransit[role],role,id,key);
 }
 const roleProvider=Object.freeze({async assertRole(role){if(!Object.hasOwn(kinds,role))denied();},async sign(role,payload){
  if(!Object.hasOwn(kinds,role)||!kinds[role].includes(payload?.kind)||payload.profile!==TEXT_PROFILE||payload.version!==TEXT_VERSION||payload.role!==TEXT_ROLES[role])denied();return signers[role].sign(payload);
 },async signBrokerRevocation(action,approval,at){return signers.principal.sign(makeBrokerRevocationPayload(action,approval,at));}});
 return Object.freeze({roleProvider,async preflight(){const checks=await Promise.allSettled(roles.map(role=>signers[role].preflight()));if(checks.some(c=>c.status!=='fulfilled'))denied();return true;},async signAttribution(payload){if(payload?.profile!=='agent-receipt.pilot-attribution.v1'||typeof payload.stage!=='string')denied();return signers.attribution.sign(payload);}});
}
