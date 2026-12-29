import {readFile,lstat,writeFile,rename} from 'node:fs/promises';
import path from 'node:path';import {fileURLToPath} from 'node:url';import {createHash,randomUUID} from 'node:crypto';
const root=path.dirname(fileURLToPath(import.meta.url));
const fail=()=>{throw new Error('Invalid or missing explicit configuration; no change made.');};
const sha=b=>createHash('sha256').update(b).digest('hex');
async function regular(p){if(!path.isAbsolute(p))fail();const st=await lstat(p);if(!st.isFile()||st.isSymbolicLink())fail();return p;}
async function directory(p){if(!path.isAbsolute(p))fail();const st=await lstat(p);if(!st.isDirectory()||st.isSymbolicLink())fail();return p;}
async function verifyRuntime(runtime){
 await directory(runtime);const manifestPath=await regular(path.join(runtime,'release-manifest.json'));if((await lstat(manifestPath)).size>64_000)fail();const buffer=await readFile(manifestPath);
 if(sha(buffer)!=='3377e9a5dba39e6f59ab49f2d139c26cc47117791efcda5a34a2ef60007b550d')fail();
 const manifest=JSON.parse(buffer);if(manifest.files.length!==94)fail();
 for(const row of manifest.files){const f=await regular(path.join(runtime,row.path));if((await lstat(f)).size!==row.size)fail();const b=await readFile(f);if(b.length!==row.size||sha(b)!==row.sha256)fail();}
 await directory(path.join(runtime,'node_modules'));return runtime;
}
function linuxAbs(p){return typeof p==='string'&&path.posix.isAbsolute(p)&&!p.split('/').includes('..')&&!/[\x00-\x1f]/.test(p);}
async function configure(){
 const [mode,...args]=process.argv.slice(2),required=mode==='verify'?['--node','--runtime','--evidence-dir','--trusted-keys']:mode==='wsl-action'?['--wsl','--distro','--user','--linux-node','--linux-runtime','--client-config']:null;
 if(!required||args.length!==required.length*2)fail();const m=new Map();for(let i=0;i<args.length;i+=2){if(!required.includes(args[i])||m.has(args[i])||!args[i+1])fail();m.set(args[i],args[i+1]);}
 let plugin,server;
 if(mode==='verify'){
  const node=await regular(m.get('--node')),runtime=await verifyRuntime(m.get('--runtime')),evidence=await directory(m.get('--evidence-dir')),trust=await regular(m.get('--trusted-keys'));
  if(path.resolve(evidence)===path.parse(path.resolve(evidence)).root)fail();
  plugin='agent-receipt';server={receipt_verify:{command:node,args:[path.join(runtime,'packages/integrations/mcp/src/stdio-verifier.mjs'),'--evidence-dir',evidence,'--trusted-keys',trust],startup_timeout_sec:30,tool_timeout_sec:30}};
 }else{
  if(process.platform!=='win32')fail();const wsl=await regular(m.get('--wsl')),distro=m.get('--distro'),user=m.get('--user'),node=m.get('--linux-node'),runtime=m.get('--linux-runtime'),client=m.get('--client-config');
  if(path.basename(wsl).toLowerCase()!=='wsl.exe'||!/^[-A-Za-z0-9._]{1,64}$/.test(distro)||!/^[-a-z0-9_]{1,32}$/.test(user)||user==='root'||![node,runtime,client].every(linuxAbs))fail();
  plugin='agent-receipt-action';server={receipt_action:{command:wsl,args:['-d',distro,'--user',user,'--exec',node,path.posix.join(runtime,'packages/integrations/pilot/src/stdio-agent-bridge.mjs'),'--config',client],startup_timeout_sec:30,tool_timeout_sec:30}};
 }
 const output=path.join(root,'plugins',plugin,'.mcp.json'),temporary=output+'.'+randomUUID()+'.tmp';
 await writeFile(temporary,JSON.stringify({mcpServers:server},null,2)+'\n',{mode:0o600,flag:'wx'});await rename(temporary,output);
 console.log('Configured local marketplace source only: '+plugin+'. No Codex installation or service started.');
}
try{await configure()}catch{console.error('Configuration denied: supply explicit valid paths and verified runtime; no server started.');process.exitCode=2;}
