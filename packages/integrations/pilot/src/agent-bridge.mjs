import https from 'node:https';
import {lstat} from 'node:fs/promises';
import {dirname,basename,isAbsolute} from 'node:path';
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {z} from 'zod';
import {validId} from '../../../core/src/text-profile.mjs';
import {sha256} from '../../../core/src/index.mjs';
import {makeGuard} from '../../coding/src/files.mjs';
import {createPilotAuth} from './auth.mjs';
const fail=()=>{throw new Error('pilot_agent_configuration_denied');};
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===keys.slice().sort().join(',');
const proposalSchema=z.strictObject({filename:z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*\.(md|txt)$/).max(85),operation:z.enum(['create','replace']),text:z.string().max(16384).refine(t=>Buffer.byteLength(t)<=16384)});
const applySchema=z.strictObject({proposalId:z.string().refine(validId)});
const schemas={propose:proposalSchema,apply:applySchema};
const deny=(status,error,uncertain=false)=>({status,body:{error,status:uncertain?'INDETERMINATE':'NOT_CHECKED'}});
const unavailable=()=>deny(0,'transport_or_response_unavailable',true);
const recognizedErrors={400:'bad_request',401:'unauthorized',403:'forbidden',404:'not_found',409:'operation_denied',413:'request_too_large',415:'unsupported_media',429:'busy',503:'idp_unavailable'};
function projectResponse(route,status,v){
 if(status===200&&route==='propose'&&exact(v,['proposalId','status'])&&validId(v.proposalId)&&v.status==='AWAITING_HUMAN_REVIEW')return {status,body:{proposalId:v.proposalId,status:v.status}};
 if(status===200&&route==='apply'&&exact(v,['overall'])&&v.overall==='INDETERMINATE')return {status,body:{overall:'INDETERMINATE'}};
 if(status===409&&exact(v,['error','status'])&&v.error==='reconcile_required'&&v.status==='INDETERMINATE')return deny(status,'reconcile_required',true);
 if(Object.hasOwn(recognizedErrors,status)&&exact(v,['error'])&&v.error===recognizedErrors[status])return deny(status,recognizedErrors[status],route==='apply'&&status===409);
 return unavailable();
}
async function guardedFile(path,max,{privateFile=false}={}){
 const parent=dirname(path),guard=await makeGuard(parent,undefined,{allowName:n=>n===basename(path)});
 if(privateFile){const d=await lstat(parent),s=await lstat(path);if(!d.isDirectory()||d.isSymbolicLink()||d.uid!==process.getuid()||(d.mode&0o077)!==0||!s.isFile()||s.isSymbolicLink()||s.uid!==process.getuid()||(s.mode&0o077)!==0)fail();}
 return {guard,bytes:await guard.read(basename(path),max)};
}
export async function createPilotAgentClient(raw){
 const config=structuredClone(raw);
 if(process.platform!=='linux'||process.getuid?.()===0||!exact(config,['url','caPath','tokenPath','identity'])||typeof config.url!=='string'||!/^https:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(config.url)||Number(config.url.split(':').at(-1))>65535||![config.caPath,config.tokenPath].every(p=>typeof p==='string'&&isAbsolute(p))||config.caPath===config.tokenPath)fail();
 const identity=config.identity;if(!exact(identity,['issuer','audience','tenant','subjects','clients','scopes','jwks',...(Object.hasOwn(identity??{},'providerProfile')?['providerProfile']:[])]))fail();
 const auth=createPilotAuth(identity),ca=(await guardedFile(config.caPath,64_000)).bytes,credential=(await guardedFile(config.tokenPath,8192,{privateFile:true})).bytes;
 const token=credential.toString('utf8').replace(/\n$/,'');if(!Buffer.from(token).equals(credential)&&!Buffer.from(token+'\n').equals(credential))fail();
 const authorization='Bearer '+token;const checkAuth=async()=>{if((await auth(authorization)).role!=='agent')fail();};await checkAuth();
 let invalid=false,busy=false;
 async function request(route,args){
  if(!Object.hasOwn(schemas,route))return deny(0,'unsupported_operation');
  const parsed=schemas[route].safeParse(args);if(!parsed.success)return deny(0,'invalid_arguments');
  if(busy)return deny(0,'bridge_busy');
  busy=true;
  try{
   if(invalid)return deny(0,'credential_or_trust_changed');
   try{await checkAuth();if(sha256((await guardedFile(config.tokenPath,8192,{privateFile:true})).bytes)!==sha256(credential)||sha256((await guardedFile(config.caPath,64_000)).bytes)!==sha256(ca))fail();}
   catch{invalid=true;return deny(0,'credential_or_trust_changed');}
   const body=Buffer.from(JSON.stringify(parsed.data));if(body.length>110_000)return deny(0,'invalid_arguments');
   return await new Promise(resolve=>{
    let timer,finished=false;
    function done(value){if(finished)return;finished=true;clearTimeout(timer);resolve(value);}
    const req=https.request(config.url+'/v1/'+route,{method:'POST',ca,rejectUnauthorized:true,minVersion:'TLSv1.3',agent:false,headers:{Authorization:authorization,'Content-Type':'application/json','Content-Length':body.length,Accept:'application/json','Cache-Control':'no-store'}},res=>{
     if(!/^application\/json(?:\s*;|$)/i.test(res.headers['content-type']??'')||res.statusCode>=300&&res.statusCode<400){res.destroy();done(unavailable());return;}
     let n=0;const chunks=[];res.on('data',c=>{n+=c.length;if(n>8192){res.destroy();done(unavailable());}else chunks.push(c);});
     res.on('error',()=>done(unavailable()));res.on('aborted',()=>done(unavailable()));res.on('end',()=>{try{done(projectResponse(route,res.statusCode,JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)))));}catch{done(unavailable());}});
    });req.on('error',()=>done(unavailable()));timer=setTimeout(()=>{req.destroy();done(unavailable());},12_000);timer.unref();req.end(body);
   });
  }catch{return unavailable();}finally{busy=false;}
 }
 return Object.freeze({propose:args=>request('propose',args),apply:args=>request('apply',args)});
}
export async function createPilotAgentBridge(config){
 const client=await createPilotAgentClient(config),server=new McpServer({name:'agent-receipt-pilot-agent',version:'0.1.0'});
 const result=r=>({content:[{type:'text',text:JSON.stringify(r)}],isError:r.status!==200});
 server.registerTool('propose_text_change',{description:'Propose one bounded allowlisted documentation change. Do not write target. Stop for separate exact human review and approval.',inputSchema:proposalSchema,annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:false}},async args=>result(await client.propose(args)));
 server.registerTool('apply_approved_text_change',{description:'Apply one separately human-approved proposal ID only. No alternative contents or automatic retry/reproposal/approval. INDETERMINATE requires independent observation; transport uncertainty requires operator reconciliation.',inputSchema:applySchema,annotations:{readOnlyHint:false,destructiveHint:true,idempotentHint:false,openWorldHint:false}},async args=>result(await client.apply(args)));
 return server;
}
