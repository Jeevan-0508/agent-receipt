import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js';
import {z} from 'zod';
import {createTextWriter,MAX_TEXT_BYTES} from './workflow.mjs';
const result=r=>({content:[{type:'text',text:JSON.stringify(r)}],isError:r.overall==='NOT_CHECKED'||r.overall==='FAILED'});
async function main(args){
 if(args.length!==2||args[0]!=='--run-dir'||!args[1]||args[1].startsWith('--'))throw new Error('invalid_configuration');
 const writer=await createTextWriter(args[1]);
 const server=new McpServer({name:'agent-receipt-text-workspace',version:'0.1.0'});
 server.registerTool('propose_text_change',{
   description:'Store a proposal only for one allowlisted flat documentation filename in a dedicated disposable workspace. No target is written. Return a proposal ID for separate operator exact-text review and explicit signed approval.',
   inputSchema:z.strictObject({filename:z.string().min(1).max(85),operation:z.enum(['create','replace']),text:z.string().max(MAX_TEXT_BYTES)}),
   annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:false}
 },async({filename,operation,text})=>result(await writer.proposeTextChange(filename,operation,text)));
 server.registerTool('apply_approved_text_change',{
   description:'Apply a single explicitly human-approved text proposal in the designated disposable workspace, once. Never accepts alternate content or paths. If rejected, stale, expired or replayed, request a fresh proposal and human approval; no automatic retry. Outcome remains unconfirmed until independent operator observation.',
   inputSchema:z.strictObject({proposalId:z.string().length(36)}),
   annotations:{readOnlyHint:false,destructiveHint:true,idempotentHint:false,openWorldHint:false}
 },async({proposalId})=>result(await writer.applyApprovedTextChange(proposalId)));
 await server.connect(new StdioServerTransport());
}
try{await main(process.argv.slice(2));}
catch{console.error('Text workspace MCP could not start: check dedicated workspace configuration and signing provisions.');process.exitCode=2;}
