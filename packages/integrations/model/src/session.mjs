import {randomBytes} from 'node:crypto';
import {z} from 'zod';
const schemas={
 propose_text_change:z.strictObject({filename:z.string().min(1).max(85),operation:z.enum(['create','replace']),text:z.string().max(16384)}),
 apply_approved_text_change:z.strictObject({handle:z.string().regex(/^[a-f0-9]{12}$/)}),
 verify_current:z.strictObject({})
};
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const no=()=>({overall:'NOT_CHECKED',error:'invalid_or_unavailable_session_action'});
const statuses=new Set(['VERIFIED','FAILED','INDETERMINATE','NOT_CHECKED']);
function minimized(r){
 if(!statuses.has(r?.overall))return no();
 const out={overall:r.overall};
 for(const k of ['authorization','integrity','signatures','execution','outcome','completeness','freshness']){
  const status=typeof r[k]==='string'?r[k]:r[k]?.status;
  if(statuses.has(status))out[k]=status;
 }
 return out;
}
export function createModelSession(backend,{filename,operation,expectedText}){
 let phase='new',id=null,handle=null,receipt=null;
 return Object.freeze({
  operatorState(){return Object.freeze({phase,proposalId:id,receipt});},
  async invoke(name,args){
   if(!Object.hasOwn(schemas,name))return no();
   const parsed=schemas[name].safeParse(args);
   if(!parsed.success)return no();
   const a=parsed.data;
   if(name==='propose_text_change'){
    if(phase!=='new'||a.filename!==filename||a.operation!==operation||Buffer.byteLength(a.text)>16384||(expectedText!==undefined&&a.text!==expectedText))return no();
    phase='proposing';
    try{
     const r=await backend.propose(a);
     if(r?.status!=='AWAITING_HUMAN_REVIEW'||!uuid.test(r.proposalId)){phase='closed';return no();}
     id=r.proposalId;handle=randomBytes(6).toString('hex');phase='pending';
     return {status:'AWAITING_HUMAN_REVIEW',handle};
    }catch{phase='closed';return no();}
   }
   if(name==='apply_approved_text_change'){
    if(phase!=='pending'||a.handle!==handle)return no();
    phase='applying';
    try{
     const r=await backend.apply(id);
     if(r?.overall==='INDETERMINATE'&&typeof r.receipt==='string'){receipt=r.receipt;phase='applied';}
     else phase='closed';
     return minimized(r);
    }catch{phase='closed';return no();}
   }
   if(phase!=='applied')return no();
   try{return minimized(await backend.verify(id,receipt));}catch{return no();}
  }
 });
}
export function parseNativeToolCall(response,expectedName){
 const calls=response?.message?.tool_calls;
 if(!Array.isArray(calls)||calls.length!==1||!Object.hasOwn(schemas,expectedName))throw new Error('native_tool_call_invalid');
 const fn=calls[0]?.function;
 if(fn?.name!==expectedName||!schemas[expectedName].safeParse(fn.arguments).success)throw new Error('native_tool_call_invalid');
 return {name:fn.name,arguments:fn.arguments};
}
export function modelTool(name){
 if(!Object.hasOwn(schemas,name))throw new Error('unknown_tool');
 const { $schema, ...parameters }=z.toJSONSchema(schemas[name]);
 return {type:'function',function:{name,description:({propose_text_change:'Propose exactly the selected text change. Does not write.',apply_approved_text_change:'Request the reviewed and separately approved action by its opaque handle.',verify_current:'Verify the currently applied receipt. No arguments.'})[name],parameters}};
}
