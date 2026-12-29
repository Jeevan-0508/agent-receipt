import {mkdir,lstat,realpath} from 'node:fs/promises';
import {dirname,basename,isAbsolute,join} from 'node:path';
import {createPublicKey} from 'node:crypto';
import {makeGuard,jsonBytes} from '../packages/integrations/coding/src/files.mjs';
import {validatePilotConfig} from '../packages/integrations/pilot/src/config.mjs';
import {initializeExternalPilotIdentity} from '../packages/integrations/pilot/src/service.mjs';
import {initializeExternalBrokerWorkspace} from '../packages/integrations/text/src/workflow.mjs';
import {TEXT_ROLES} from '../packages/core/src/text-profile.mjs';
import {sha256} from '../packages/core/src/index.mjs';
const deny=()=>{throw new Error('invalid_external_provision');};
async function readJson(path,max){if(!isAbsolute(path))deny();return (await makeGuard(dirname(path),undefined,{allowName:n=>n===basename(path)})).json(basename(path),max);}
async function absent(path){try{await lstat(path);return false;}catch(e){if(e.code==='ENOENT')return true;throw e;}}
async function main(){
 const [a,c,b,p,...rest]=process.argv.slice(2);if(a!=='--config'||b!=='--public-provision'||!c||!p||rest.length||process.platform!=='linux'||process.getuid?.()===0)deny();
 const config=validatePilotConfig(await readJson(c,32_000)),provision=await readJson(p,16_000),keys=provision?.publicKeys;
 if(!config.roleTransit||!config.auditTransit||Object.keys(provision).sort().join(',')!=='publicKeys,targets'||!keys||Object.keys(keys).sort().join(',')!=='agent,attribution,audit,observer,principal'||new Set(Object.values(keys)).size!==5)deny();
 for(const val of Object.values(keys)){if(typeof val!=='string'||val.length>256)deny();const key=createPublicKey({key:Buffer.from(val,'base64url'),format:'der',type:'spki'});if(key.asymmetricKeyType!=='ed25519'||key.export({format:'der',type:'spki'}).toString('base64url')!==val)deny();}
 const paths=[config.root,config.operatorKeyDir,config.identityDir,dirname(config.auditAnchorPath)],parent=await realpath(dirname(config.root));
 const normalized=await Promise.all(paths.map(async path=>join(await realpath(dirname(path)),basename(path))));
 if(new Set(normalized).size!==4||!normalized.every(path=>dirname(path)===parent)||!(await Promise.all(normalized.map(absent))).every(Boolean))deny();
 const trust=Object.fromEntries(Object.entries(TEXT_ROLES).map(([role,id])=>[id,keys[role]]));
 const run=await initializeExternalBrokerWorkspace(config.root,provision.targets,config.operatorKeyDir,trust);
 await initializeExternalPilotIdentity(config.identityDir,keys.attribution);await mkdir(dirname(config.auditAnchorPath),{mode:0o700});
 const scope={issuerRef:sha256({issuer:config.issuer}),tenantRef:sha256({issuer:config.issuer,tenant:config.tenant})};scope.runRef=sha256({...scope,runId:run.runId});
 const anchor=await makeGuard(dirname(config.auditAnchorPath),undefined,{allowName:n=>n===basename(config.auditAnchorPath)});
 await anchor.createExclusive(basename(config.auditAnchorPath),jsonBytes({profile:'agent-receipt.audit-anchor.v1',version:'1',signer:'pilot-audit-snapshot',publicKey:keys.audit,scope}),{durableDirectory:true});
 console.log('Created fresh public-only external role provisions; actual provider permissions are not validated by provisioning.');
}
try{await main();}catch{console.error('External provision denied or incomplete; quarantine partial fresh paths; no PEM fallback.');process.exitCode=2;}
