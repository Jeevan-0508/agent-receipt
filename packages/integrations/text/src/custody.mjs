import {createPrivateKey,createPublicKey} from 'node:crypto';
import {signRecord,verifyRecord,STATUS} from '../../../core/src/index.mjs';
import {TEXT_PROFILE,TEXT_VERSION,TEXT_ROLES} from '../../../core/src/text-profile.mjs';

import {makeBrokerRevocationPayload} from './broker-ledger.mjs';

const permitted=Object.freeze({principal:Object.freeze(['approval']),observer:Object.freeze(['before','after']),agent:Object.freeze(['execution'])});
// Local provider contract. Not an RPC or MCP signing oracle: the only callers
// are the role-specific, validated workflow functions in their own process.
// The operator may substitute a protected provider later; never return a key.
export function createRoleProvider(keysGuard,trust,allowedRoles){
  const roles=new Set(allowedRoles);
  const keys=new Map();
  async function keyFor(role){
    if(!roles.has(role)||!Object.hasOwn(permitted,role))throw new Error('role_signing_denied');
    if(!keys.has(role)){
      const id=TEXT_ROLES[role],key=createPrivateKey(await keysGuard.read(`${role}.pem`,4096));
      const pub=createPublicKey(key).export({format:'der',type:'spki'}).toString('base64url');
      if(key.asymmetricKeyType!=='ed25519'||!Object.hasOwn(trust,id)||trust[id]!==pub)throw new Error('role_key_mismatch');
      keys.set(role,key);
    }
    return keys.get(role);
  }
  return Object.freeze({
    async assertRole(role){await keyFor(role);},
    async signBrokerRevocation(action,approval,at){
      const privateKey=await keyFor('principal'),payload=makeBrokerRevocationPayload(action,approval,at);
      return signRecord(payload,{id:TEXT_ROLES.principal,privateKey});
    },
    async sign(role,payload){
      if(!roles.has(role)||!Object.hasOwn(permitted,role)||!permitted[role].includes(payload?.kind)||
        payload.profile!==TEXT_PROFILE||payload.version!==TEXT_VERSION||payload.role!==TEXT_ROLES[role])
        throw new Error('role_signing_denied');
      const id=TEXT_ROLES[role],key=await keyFor(role);
      const record=signRecord(payload,{id,privateKey:key});
      if(verifyRecord(record,trust).status!==STATUS.VERIFIED)throw new Error('role_signature_failed');
      return record;
    }
  });
}
