import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { createCodingWriter } from './workflow.mjs';

async function main(args){
  if(args.length!==2||args[0]!=='--run-dir'||!args[1]||args[1].startsWith('--'))throw new Error('invalid_writer_configuration');
  const writer=await createCodingWriter(args[1]);
  const server=new McpServer({name:'agent-receipt-coding-preview',version:'0.1.0'});
  server.registerTool('apply_approved_demo_change',{
    description:'Apply the one exact operator-approved synthetic README fixture change, once, in the configured preview run. No arbitrary edits or access to other repositories. Await separate operator post-observation before claiming VERIFIED.',
    inputSchema:z.strictObject({approvalId:z.string().length(36)}),
    annotations:{readOnlyHint:false,destructiveHint:true,idempotentHint:false,openWorldHint:false}
  },async({approvalId})=>{
    const result=await writer.applyApprovedChange(approvalId);
    return {content:[{type:'text',text:JSON.stringify(result)}],isError:result.overall==='NOT_CHECKED'||result.overall==='FAILED'};
  });
  await server.connect(new StdioServerTransport());
}
try{await main(process.argv.slice(2));}
catch{console.error('Agent Receipt coding preview could not start: check the configured synthetic run and signing provisions.');process.exitCode=2;}
