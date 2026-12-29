import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
const entry=path=>fileURLToPath(new URL(path,import.meta.url));
export async function connectModelBackend({root,protectedMode=false,anchor}){
 const clients=[];
 async function connect(path,args){
  const c=new Client({name:'agent-receipt-model-adapter',version:'0.1.0'});
  clients.push(c);
  await c.connect(new StdioClientTransport({command:process.execPath,args:[entry(path),...args],stderr:'pipe'}));
  return c;
 }
 async function call(c,name,args){
  const r=await c.callTool({name,arguments:args});
  if(r.content?.length!==1||r.content[0]?.type!=='text')throw new Error('invalid_backend_response');
  return JSON.parse(r.content[0].text);
 }
 async function close(){await Promise.allSettled(clients.map(c=>c.close()));}
 try{
  const w=await connect(protectedMode?'../../text/src/stdio-broker.mjs':'../../text/src/stdio-text-writer.mjs',['--run-dir',root,...(protectedMode?['--trusted-keys',anchor]:[])]);
  const v=protectedMode?w:await connect('../../mcp/src/stdio-verifier.mjs',['--evidence-dir',join(root,'evidence'),'--trusted-keys',join(root,'trusted-keys.json')]);
  return {propose:args=>call(w,'propose_text_change',args),apply:proposalId=>call(w,'apply_approved_text_change',{proposalId}),verify:(proposalId,filename)=>protectedMode?call(v,'verify_text_receipt',{proposalId}):call(v,'verify_receipt',{filename}),close};
 }catch(e){await close();throw e;}
}
