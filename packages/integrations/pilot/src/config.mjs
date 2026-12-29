import {isAbsolute} from 'node:path';
import {createPilotAuth} from './auth.mjs';
import {validateAuditTransit} from './transit-audit.mjs';
import {validateRoleTransit} from './transit-roles.mjs';
export function validatePilotConfig(config){
 if(!config||typeof config!=='object'||Array.isArray(config))throw new Error('invalid_configuration');
 const base='audience,clients,identityDir,issuer,jwks,operatorKeyDir,port,root,scopes,subjects,tenant,transport';
 const keys=Object.keys(config).filter(k=>!['auditAnchorPath','providerProfile','introspection','principalAssurance','auditTransit','roleTransit'].includes(k)).sort().join(',');
 if(!['http-dev','https'].includes(config.transport)||keys!==(config.transport==='https'?base.replace(',transport',',tlsCertPath,tlsKeyPath,transport'):base)||
    !Number.isInteger(config.port)||config.port<0||config.port>65535||
    ![config.root,config.operatorKeyDir,config.identityDir,...(Object.hasOwn(config,'auditAnchorPath')?[config.auditAnchorPath]:[]),...(config.transport==='https'?[config.tlsCertPath,config.tlsKeyPath]:[])].every(p=>typeof p==='string'&&isAbsolute(p)))throw new Error('invalid_configuration');
 if(Object.hasOwn(config,'introspection')){
  if(config.transport!=='https')throw new Error('live_identity_https_required');
  const i=config.introspection;
  const origin=new URL(config.issuer);
  if(origin.protocol!=='https:'||origin.hostname!=='127.0.0.1'||!origin.port||origin.username||origin.password||origin.search||origin.hash||!/^\/realms\/[A-Za-z0-9._-]+$/.test(origin.pathname)||config.providerProfile!=='keycloak-at+jwt-v1'||!i||Object.keys(i).sort().join(',')!=='caPath,credentialsPath,endpoint'||typeof i.endpoint!=='string'||i.endpoint!==config.issuer+'/protocol/openid-connect/token/introspect'||![i.caPath,i.credentialsPath].every(p=>typeof p==='string'&&isAbsolute(p)))throw new Error('invalid_introspection_config');
 }
 if(Object.hasOwn(config,'principalAssurance')&&!Object.hasOwn(config,'introspection'))throw new Error('live_introspection_required_for_assurance');
 createPilotAuth(config);validateAuditTransit(config);validateRoleTransit(config);return config;
}
