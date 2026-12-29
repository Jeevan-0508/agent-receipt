import {modelTool,parseNativeToolCall} from './session.mjs';
export const MODEL_ALLOWLIST=Object.freeze(['qwen2.5:0.5b','qwen2.5:1.5b','llama3.2:3b','mistral:7b']);
const LIMIT=128_000;
export async function callLocalModel(model,tool,prompt,fetcher=fetch){
 if(!MODEL_ALLOWLIST.includes(model)||typeof prompt!=='string'||Buffer.byteLength(prompt)>4096)throw new Error('model_or_prompt_not_allowed');
 const response=await fetcher('http://127.0.0.1:11434/api/chat',{
  method:'POST',redirect:'error',signal:AbortSignal.timeout(120_000),
  headers:{'Content-Type':'application/json'},
  body:JSON.stringify({model,stream:false,messages:[{role:'user',content:prompt}],tools:[modelTool(tool)],options:{temperature:0,num_predict:256}})
 });
 if(!response.ok||!response.body)throw new Error('local_model_unavailable');
 const reader=response.body.getReader(),chunks=[];let total=0;
 try{
  while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>LIMIT)throw new Error('model_response_too_large');chunks.push(Buffer.from(value));}
 }finally{await reader.cancel().catch(()=>{});}
 return parseNativeToolCall(JSON.parse(Buffer.concat(chunks).toString('utf8')),tool);
}
