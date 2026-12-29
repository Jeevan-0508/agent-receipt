import { initializeRun, observeBefore, approveRun, observeAfter } from '../packages/integrations/coding/src/workflow.mjs';

async function main(args){
  const [command,flag,root,...rest]=args;
  if(flag!=='--run-dir'||typeof root!=='string'||!root||root.startsWith('--'))throw new Error('invalid_arguments');
  if(command==='approve'){
    if(rest.length!==2||rest[0]!=='--approval-id')throw new Error('invalid_arguments');
    return approveRun(root,rest[1]);
  }
  if(rest.length)throw new Error('invalid_arguments');
  if(command==='init')return initializeRun(root);
  if(command==='observe-before')return observeBefore(root);
  if(command==='observe-after')return observeAfter(root);
  throw new Error('invalid_arguments');
}
try{console.log(JSON.stringify(await main(process.argv.slice(2)),null,2));}
catch{console.error('Coding preview command failed: check the command, configured synthetic run directory, approval, role evidence and file permissions.');process.exitCode=2;}
