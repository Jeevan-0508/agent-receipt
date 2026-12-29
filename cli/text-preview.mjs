import {initializeTextWorkspace,initializeProtectedTextWorkspace,initializeBrokerWorkspace,reviewTextProposal,approveTextProposal,rejectTextProposal,observeTextAfter,inspectBrokerReconciliation,revokeBrokerApproval} from '../packages/integrations/text/src/workflow.mjs';
function options(rest){
 if(rest.length===0)return {};
 if(rest.length===2&&rest[0]==='--operator-key-dir'&&typeof rest[1]==='string')return {operatorKeyDir:rest[1]};
 throw new Error('invalid_arguments');
}
async function main(args){
 const [command,flag,root,...rest]=args;
 if(flag!=='--run-dir'||typeof root!=='string'||!root||root.startsWith('--'))throw new Error('invalid_arguments');
 if(command==='init'||command==='init-protected'||command==='init-broker'){
  if(rest[0]!=='--targets'||typeof rest[1]!=='string')throw new Error('invalid_arguments');
  const opts=options(rest.slice(2)),targets=rest[1].split(',');
  if(command==='init'){if(opts.operatorKeyDir)throw new Error('invalid_arguments');return initializeTextWorkspace(root,targets);}
  if(!opts.operatorKeyDir)throw new Error('invalid_arguments');return command==='init-broker'?initializeBrokerWorkspace(root,targets,opts.operatorKeyDir):initializeProtectedTextWorkspace(root,targets,opts.operatorKeyDir);
 }
 if(rest[0]!=='--proposal-id'||typeof rest[1]!=='string')throw new Error('invalid_arguments');
 const id=rest[1];
 if(command==='approve'){
  if(rest[2]!=='--review-digest'||typeof rest[3]!=='string')throw new Error('invalid_arguments');
  return approveTextProposal(root,id,rest[3],options(rest.slice(4)));
 }
 if(command==='revoke'){
  if(rest[2]!=='--approval-digest'||typeof rest[3]!=='string')throw new Error('invalid_arguments');
  return revokeBrokerApproval(root,id,rest[3],options(rest.slice(4)));
 }
 const opts=options(rest.slice(2));
 if(command==='review')return reviewTextProposal(root,id,opts);
 if(command==='reject'&&!opts.operatorKeyDir)return rejectTextProposal(root,id);
 if(command==='observe-after')return observeTextAfter(root,id,opts);
 if(command==='inspect-reconciliation')return inspectBrokerReconciliation(root,id,opts);
 throw new Error('invalid_arguments');
}
try{console.log(JSON.stringify(await main(process.argv.slice(2)),null,2));}
catch{console.error('Text workspace command failed. Check the synthetic workspace, proposal state, exact review digest, custody provision and permissions; request a fresh proposal/approval if necessary.');process.exitCode=2;}
