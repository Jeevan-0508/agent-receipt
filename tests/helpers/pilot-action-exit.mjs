import {readFile} from 'node:fs/promises';
import {startPilotServer} from '../../packages/integrations/pilot/src/service.mjs';
const config=JSON.parse(await readFile(process.argv[2],'utf8'));
const server=await startPilotServer(config,{checkpoint:stage=>{if(stage==='apply-action-returned')process.exit(79);}});
console.log(server.url);
