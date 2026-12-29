import {mkdtemp,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createInterface} from 'node:readline/promises';
import {stdin,stdout} from 'node:process';
import {initializeTextWorkspace,initializeBrokerWorkspace} from '../packages/integrations/text/src/workflow.mjs';
import {createModelSession} from '../packages/integrations/model/src/session.mjs';
import {connectModelBackend} from '../packages/integrations/model/src/backend.mjs';
import {MODEL_ALLOWLIST,callLocalModel} from '../packages/integrations/model/src/ollama.mjs';

const before='Before\n',after='After\n';
async function main(args){
 const [flag,model,consent,...rest]=args;
 if(flag!=='--ollama'||!MODEL_ALLOWLIST.includes(model)||consent!=='--synthetic-only'||rest.length>1||rest.length&&rest[0]!=='--protected-broker'||!stdin.isTTY||!stdout.isTTY)throw new Error('invalid_configuration_or_noninteractive');
 const protectedMode=rest.length===1;
 if(protectedMode&&process.platform!=='linux')throw new Error('protected_broker_linux_only');
 const base=await mkdtemp(join(tmpdir(),'agent-receipt-model-preview-')),root=join(base,'run'),vault=join(base,'vault');
 if(protectedMode)await initializeBrokerWorkspace(root,['README.md'],vault);else await initializeTextWorkspace(root,['README.md']);
 const target=join(root,'workspace','README.md');await writeFile(target,before);
 const b=await connectModelBackend({root,protectedMode,anchor:join(vault,'trusted-keys.json')});
 const s=createModelSession(b,{filename:'README.md',operation:'replace',expectedText:after});
 const terminal=createInterface({input:stdin,output:stdout});
 const opt=protectedMode?' --operator-key-dir "'+vault+'"':'';
 const operator=()=> ' --run-dir "'+root+'" --proposal-id "'+s.operatorState().proposalId+'"';
 async function native(name,prompt){
  const c=await callLocalModel(model,name,prompt);
  const r=await s.invoke(c.name,c.arguments);
  console.log('Native model requested',name,'; adapter reported',JSON.stringify(r));
  return r;
 }
 try{
  console.log('Synthetic only. Separate operator terminal required. Generated run:',root);
  const p=await native('propose_text_change','Call propose_text_change once with filename README.md, operation replace, text exactly '+JSON.stringify(after)+'. Use tool, not prose.');
  if(p.status!=='AWAITING_HUMAN_REVIEW'||await readFile(target,'utf8')!==before)throw new Error('proposal_failed');
  console.log('In a separate terminal, review exact before/after and copy reviewDigest.\nnode cli/text-preview.mjs review'+operator()+opt);
  console.log('If and only if correct, explicitly approve:\nnode cli/text-preview.mjs approve'+operator()+' --review-digest "<DIGEST>"'+opt);
  if(await terminal.question('After a separate successful human approval, type APPLY (anything else stops): ')!=='APPLY')throw new Error('operator_stopped');
  const a=await native('apply_approved_text_change','Call apply_approved_text_change once with handle exactly '+JSON.stringify(p.handle)+'. Use tool, not prose.');
  if(a.overall!=='INDETERMINATE'||await readFile(target,'utf8')!==after)throw new Error('apply_failed');
  if((await native('verify_current','Call verify_current with empty object {}. Use tool, not prose.')).overall!=='INDETERMINATE')throw new Error('pre_observer_check_failed');
  console.log('In a separate terminal, independently observe actual target state:\nnode cli/text-preview.mjs observe-after'+operator()+opt);
  if(await terminal.question('After separate successful observation, type VERIFY: ')!=='VERIFY')throw new Error('operator_stopped');
  if((await native('verify_current','Call verify_current with empty object {}. Use tool, not prose.')).overall!=='VERIFIED')throw new Error('final_verification_failed');
  console.log('Completed: native model tool requests, trusted adapter MCP calls and deterministic VERIFIED result. No production or native host confinement claim.');
 }finally{terminal.close();await b.close();console.log('Synthetic local run retained for operator inspection. Contains generated private keys; never share/archive this directory.');}
}
try{await main(process.argv.slice(2));}
catch{console.error('Model preview stopped. No repair, retry or automatic approval. Use a fresh synthetic session after investigation.');process.exitCode=2;}
