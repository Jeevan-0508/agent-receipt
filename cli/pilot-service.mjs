import {isAbsolute,dirname,basename} from 'node:path';
import {makeGuard} from '../packages/integrations/coding/src/files.mjs';
import {initializePilotIdentity,startPilotServer} from '../packages/integrations/pilot/src/service.mjs';
import {validatePilotConfig} from '../packages/integrations/pilot/src/config.mjs';
import {initializePilotAuditKey} from '../packages/integrations/pilot/src/snapshot-key.mjs';
async function main(args){
 const [command,flag,path,...rest]=args;
 if(rest.length||!path||!isAbsolute(path))throw new Error('invalid_arguments');
 if(command==='init-identity'&&flag==='--dir'){await initializePilotIdentity(path);console.log('Pilot attribution provision created. Keep identity directory private.');return;}
 if(!['serve','init-audit','check-config'].includes(command)||flag!=='--config')throw new Error('invalid_arguments');
 const guard=await makeGuard(dirname(path),undefined,{allowName:n=>n===basename(path)}),config=await guard.json(basename(path),32_000);
 validatePilotConfig(config);
 if(command==='check-config'){console.log('Pilot configuration shape and pinned identity policy validated; not service readiness.');return;}
 if(command==='init-audit'){await initializePilotAuditKey(config);console.log('Dedicated audit signing key provisioned. Independently safeguard and transfer the separate public anchor.');return;}
 const server=await startPilotServer(config,{port:config.port,transport:config.transport,tlsCertPath:config.tlsCertPath,tlsKeyPath:config.tlsKeyPath});
 console.log('Local synthetic pilot service listening at '+server.url+'. Loopback HTTPS or explicit development HTTP only; not production deployment.');
 for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>server.close());
}
try{await main(process.argv.slice(2));}
catch{console.error('Pilot service unavailable: check explicit trusted local configuration and provisions.');process.exitCode=2;}
