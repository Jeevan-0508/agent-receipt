import test from 'node:test';
import assert from 'node:assert/strict';
import {createModelSession,parseNativeToolCall} from '../packages/integrations/model/src/session.mjs';
function fixture(){
 const calls=[];
 const backend={async propose(args){calls.push(['propose',args]);return {status:'AWAITING_HUMAN_REVIEW',proposalId:'5eb4903e-01ef-4bb5-8e10-ce22e111d17a'};},async apply(id){calls.push(['apply',id]);return {overall:'INDETERMINATE',receipt:'private-long-id.json'};},async verify(id,receipt){calls.push(['verify',id,receipt]);return {overall:'VERIFIED',receipt};}};
 return {calls,backend,session:createModelSession(backend,{filename:'README.md',operation:'replace'})};
}
const proposal={filename:'README.md',operation:'replace',text:'After\n'};
test('single action session yields opaque handle only, exact schema and deterministic verification',async()=>{
 const {session,calls}=fixture();
 assert.equal((await session.invoke('verify_current',{})).overall,'NOT_CHECKED');
 assert.equal((await session.invoke('propose_text_change',{...proposal,extra:1})).overall,'NOT_CHECKED');
 assert.equal((await session.invoke('propose_text_change',{...proposal,filename:'notes.txt'})).overall,'NOT_CHECKED');
 assert.equal(calls.length,0);
 const p=await session.invoke('propose_text_change',proposal);
 assert.match(p.handle,/^[a-f0-9]{12}$/);assert.equal(p.proposalId,undefined);
 assert.ok(session.operatorState().proposalId);
 assert.equal((await session.invoke('propose_text_change',proposal)).overall,'NOT_CHECKED');
 assert.equal((await session.invoke('apply_approved_text_change',{handle:'000000000000'})).overall,'NOT_CHECKED');
 assert.equal((await session.invoke('apply_approved_text_change',{handle:p.handle})).overall,'INDETERMINATE');
 assert.equal((await session.invoke('apply_approved_text_change',{handle:p.handle})).overall,'NOT_CHECKED');
 assert.equal((await session.invoke('verify_current',{filename:'private-long-id.json'})).overall,'NOT_CHECKED');
 const v=await session.invoke('verify_current',{});assert.equal(v.overall,'VERIFIED');assert.equal(v.receipt,undefined);
 assert.deepEqual(calls.map(c=>c[0]),['propose','apply','verify']);
});
test('cross-session handle and failed apply cannot be retried',async()=>{
 const a=fixture(),b=fixture();const p=await a.session.invoke('propose_text_change',proposal),q=await b.session.invoke('propose_text_change',proposal);
 assert.notEqual(p.handle,q.handle);
 assert.equal((await b.session.invoke('apply_approved_text_change',{handle:p.handle})).overall,'NOT_CHECKED');
 b.backend.apply=async()=>({overall:'NOT_CHECKED',error:'approval_missing'});
 assert.equal((await b.session.invoke('apply_approved_text_change',{handle:q.handle})).overall,'NOT_CHECKED');
 assert.equal((await b.session.invoke('apply_approved_text_change',{handle:q.handle})).overall,'NOT_CHECKED');
 assert.equal((await b.session.invoke('verify_current',{})).overall,'NOT_CHECKED');
});
test('native tool extraction rejects multiple, absent, malformed, wrong tool and stringified arguments',()=>{
 const response=(...tool_calls)=>({message:{tool_calls}});
 const good={function:{name:'verify_current',arguments:{}}};
 assert.deepEqual(parseNativeToolCall(response(good),'verify_current'),{name:'verify_current',arguments:{}});
 for(const bad of [response(),response(good,good),response({function:{name:'other',arguments:{}}}),response({function:{name:'verify_current',arguments:'{}'}}),response({function:{name:'verify_current',arguments:[]}})])assert.throws(()=>parseNativeToolCall(bad,'verify_current'));
});
import {mkdtemp,rm,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {initializeTextWorkspace,initializeBrokerWorkspace,reviewTextProposal,approveTextProposal,observeTextAfter} from '../packages/integrations/text/src/workflow.mjs';
import {connectModelBackend} from '../packages/integrations/model/src/backend.mjs';
for(const protectedMode of [false,true])test('actual SDK stdio session with separate approval and observer: '+(protectedMode?'protected broker':'ordinary writer'),async t=>{
 if(protectedMode&&process.platform!=='linux'){t.skip('Linux broker durability prototype');return;}
 const base=await mkdtemp(join(tmpdir(),'receipt-model-'));t.after(()=>rm(base,{recursive:true,force:true}));
 const root=join(base,'run'),vault=join(base,'vault'),options=protectedMode?{operatorKeyDir:vault}:{};
 if(protectedMode)await initializeBrokerWorkspace(root,['README.md'],vault);else await initializeTextWorkspace(root,['README.md']);
 const target=join(root,'workspace','README.md');await writeFile(target,'Before\n');
 const backend=await connectModelBackend({root,protectedMode,anchor:join(vault,'trusted-keys.json')});t.after(()=>backend.close());
 const s=createModelSession(backend,{filename:'README.md',operation:'replace',expectedText:'After\n'});
 assert.equal((await s.invoke('propose_text_change',{...proposal,text:'Different'})).overall,'NOT_CHECKED');
 const p=await s.invoke('propose_text_change',proposal);assert.equal(p.status,'AWAITING_HUMAN_REVIEW');
 assert.equal(await readFile(target,'utf8'),'Before\n');
 const id=s.operatorState().proposalId;
 const review=await reviewTextProposal(root,id,options);assert.equal(review.afterText,'After\n');
 await approveTextProposal(root,id,review.reviewDigest,options);
 assert.equal((await s.invoke('apply_approved_text_change',{handle:p.handle})).overall,'INDETERMINATE');
 assert.equal(await readFile(target,'utf8'),'After\n');
 assert.equal((await s.invoke('verify_current',{})).overall,'INDETERMINATE');
 assert.equal((await observeTextAfter(root,id,options)).overall,'VERIFIED');
 assert.equal((await s.invoke('verify_current',{})).overall,'VERIFIED');
 assert.equal((await s.invoke('apply_approved_text_change',{handle:p.handle})).overall,'NOT_CHECKED');
});
import {callLocalModel,MODEL_ALLOWLIST} from '../packages/integrations/model/src/ollama.mjs';
test('explicit local model runner allowlist, fixed endpoint and no response repair',async()=>{
 assert.ok(MODEL_ALLOWLIST.includes('qwen2.5:0.5b'));
 let n=0;
 const mock=async(url,options)=>{
  n++;assert.equal(url,'http://127.0.0.1:11434/api/chat');assert.equal(options.redirect,'error');
  const body=JSON.parse(options.body);assert.equal(body.model,'qwen2.5:0.5b');assert.equal(body.stream,false);assert.equal(body.tools.length,1);assert.equal(body.tools[0].function.name,'verify_current');
  return new Response(JSON.stringify({message:{tool_calls:[{function:{name:'verify_current',arguments:{}}}]}}));
 };
 await assert.rejects(callLocalModel('other','verify_current','x',mock));assert.equal(n,0);
 assert.deepEqual(await callLocalModel('qwen2.5:0.5b','verify_current','x',mock),{name:'verify_current',arguments:{}});
 assert.equal(n,1);
 await assert.rejects(callLocalModel('qwen2.5:0.5b','verify_current','x',async()=>new Response('x'.repeat(140000))));
});
test('live stdio protected broker refuses pending approved action after anchor change',async t=>{
 if(process.platform!=='linux'){t.skip('Linux broker durability prototype');return;}
 const base=await mkdtemp(join(tmpdir(),'receipt-live-broker-'));t.after(()=>rm(base,{recursive:true,force:true}));
 const root=join(base,'run'),vault=join(base,'vault'),anchor=join(vault,'trusted-keys.json'),options={operatorKeyDir:vault};
 await initializeBrokerWorkspace(root,['README.md'],vault);
 const target=join(root,'workspace','README.md');await writeFile(target,'Before\n');
 const b=await connectModelBackend({root,protectedMode:true,anchor});t.after(()=>b.close());
 const s=createModelSession(b,{filename:'README.md',operation:'replace'});
 const p=await s.invoke('propose_text_change',proposal),id=s.operatorState().proposalId;
 const review=await reviewTextProposal(root,id,options);await approveTextProposal(root,id,review.reviewDigest,options);
 const saved=JSON.parse(await readFile(anchor,'utf8'));const keys=Object.keys(saved);
 saved[keys[0]]=saved[keys[1]];await writeFile(anchor,JSON.stringify(saved));
 assert.equal((await s.invoke('apply_approved_text_change',{handle:p.handle})).overall,'NOT_CHECKED');
 assert.equal(await readFile(target,'utf8'),'Before\n');
});
test('live stdio protected broker refuses verify and propose after authoritative anchor drift',async t=>{
 if(process.platform!=='linux'){t.skip('Linux broker durability prototype');return;}
 const base=await mkdtemp(join(tmpdir(),'receipt-live-broker-verify-'));t.after(()=>rm(base,{recursive:true,force:true}));
 const root=join(base,'run'),vault=join(base,'vault'),anchor=join(vault,'trusted-keys.json'),options={operatorKeyDir:vault};
 await initializeBrokerWorkspace(root,['README.md'],vault);
 await writeFile(join(root,'workspace','README.md'),'Before\n');
 const b=await connectModelBackend({root,protectedMode:true,anchor});t.after(()=>b.close());
 const p=await b.propose(proposal),id=p.proposalId;
 const review=await reviewTextProposal(root,id,options);await approveTextProposal(root,id,review.reviewDigest,options);
 await b.apply(id);await observeTextAfter(root,id,options);assert.equal((await b.verify(id)).overall,'VERIFIED');
 const saved=JSON.parse(await readFile(anchor,'utf8')),keys=Object.keys(saved);
 await writeFile(anchor,JSON.stringify({...saved,[keys[0]]:saved[keys[1]]}));
 assert.equal((await b.verify(id)).error,'trust_anchor_changed');assert.equal((await b.propose(proposal)).error,'trust_anchor_changed');
 await writeFile(anchor,JSON.stringify(saved));
 assert.equal((await b.verify(id)).error,'trust_anchor_changed');
});
