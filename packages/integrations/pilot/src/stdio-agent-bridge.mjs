import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js';
import {dirname,basename,isAbsolute} from 'node:path';
import {makeGuard} from '../../coding/src/files.mjs';
import {createPilotAgentBridge} from './agent-bridge.mjs';
try{
 const [flag,path,...rest]=process.argv.slice(2);if(flag!=='--config'||!path||!isAbsolute(path)||rest.length)throw new Error();
 const guard=await makeGuard(dirname(path),undefined,{allowName:n=>n===basename(path)}),config=await guard.json(basename(path),32_000);
 const server=await createPilotAgentBridge(config);await server.connect(new StdioServerTransport(process.stdin,process.stdout,{maxBufferSize:128_000}));
}catch{console.error('Pilot agent bridge unavailable: check explicit client configuration and agent credential. No fallback.');process.exitCode=2;}
