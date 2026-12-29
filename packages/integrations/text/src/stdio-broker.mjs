import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js';
import {z} from 'zod';
import {createBrokerWriter,MAX_TEXT_BYTES} from './workflow.mjs';

export const MAX_BROKER_FRAME=128_000;
const result=r=>({content:[{type:'text',text:JSON.stringify(r)}],isError:r.overall==='NOT_CHECKED'||r.overall==='FAILED'});
async function main(args){
 const [flag,root,trustFlag,anchor,...rest]=args;
 if(flag!=='--run-dir'||!root||root.startsWith('--')||trustFlag!=='--trusted-keys'||!anchor||rest.length)throw new Error('invalid_broker_configuration');
 const writer=await createBrokerWriter(root,anchor);
 const server=new McpServer({name:'agent-receipt-protected-text-broker',version:'0.1.0'});
 server.registerTool('propose_text_change',{
   description:'Store one bounded allowlisted documentation proposal only. No target is written. Stop for separate operator exact-text review and explicit signed approval.',
   inputSchema:z.strictObject({filename:z.string().min(1).max(85),operation:z.enum(['create','replace']),text:z.string().max(MAX_TEXT_BYTES)}),
   annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:false}
 },async({filename,operation,text})=>result(await writer.proposeTextChange(filename,operation,text)));
 server.registerTool('apply_approved_text_change',{
   description:'Apply a single explicitly human-approved text proposal in protected broker state. No alternative contents or paths. Durable one-use reservation before write; rejected/stale/expired/replayed requests require fresh human approval. Independent operator observation is required to verify outcome.',
   inputSchema:z.strictObject({proposalId:z.string().length(36)}),
   annotations:{readOnlyHint:false,destructiveHint:true,idempotentHint:false,openWorldHint:false}
 },async({proposalId})=>result(await writer.applyApprovedTextChange(proposalId)));
 server.registerTool('verify_text_receipt',{
   description:'Verify the bounded receipt and matching protected reservation for a single known proposal ID. Returns only verification dispositions, no raw evidence.',
   inputSchema:z.strictObject({proposalId:z.string().length(36)}),
   annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}
 },async({proposalId})=>result(await writer.verifyTextReceipt(proposalId)));
 // Fixed local stdio channel only. No socket listener or arbitrary signer/tool.
 await server.connect(new StdioServerTransport(process.stdin,process.stdout,{maxBufferSize:MAX_BROKER_FRAME}));
}
try{await main(process.argv.slice(2));}
catch{console.error('Protected broker unavailable: check broker run mode and authoritative public trust. No unconfined writer fallback.');process.exitCode=2;}
