import {spawnSync} from 'node:child_process';
import {realpath} from 'node:fs/promises';
import {join,isAbsolute,dirname,relative,basename,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {makeGuard} from '../../coding/src/files.mjs';
import {validId} from '../../../core/src/text-profile.mjs';

const UN='/usr/bin/unshare',BWRAP='/usr/bin/bwrap';
const CHECKOUT=fileURLToPath(new URL('../../../../',import.meta.url));
const base=()=>['--user','--map-root-user','--net','--',BWRAP,
  '--unshare-user','--disable-userns','--assert-userns-disabled','--unshare-pid','--unshare-ipc','--unshare-uts',
  '--die-with-parent','--new-session','--cap-drop','ALL','--clearenv','--setenv','PATH','/usr/bin','--setenv','HOME','/tmp',
  '--ro-bind','/usr','/usr','--symlink','usr/bin','/bin','--symlink','usr/lib','/lib','--symlink','usr/lib64','/lib64',
  '--proc','/proc','--dev','/dev','--tmpfs','/tmp'];
const inside=(parent,child)=>{const rel=relative(parent,child);return rel===''||(rel!=='..'&&!rel.startsWith('..'+sep)&&!isAbsolute(rel));};
export function probeProtectedIsolation(){
  if(process.platform!=='linux')return {supported:false,reason:'rootless Linux namespace proof unavailable on this platform'};
  const r=spawnSync(UN,[...base(),'--','/usr/bin/true'],{encoding:'utf8',timeout:5000,stdio:'ignore'});
  if(r.error?.code==='ENOENT')return {supported:false,reason:'rootless unshare or bubblewrap unavailable'};
  if(r.status!==0)return {supported:false,reason:'rootless namespace capability probe failed; no fallback'};
  return {supported:true};
}
export async function protectedLaunch(root,{entry='writer',stage,proposalId='',vaultProbe,trustedKeysPath}={}){
  if(!probeProtectedIsolation().supported)throw new Error('protected_isolation_unavailable');
  if(typeof root!=='string'||!isAbsolute(root)||!['writer','proof-client'].includes(entry))throw new Error('invalid_protected_launch');
  const g=await makeGuard(root,undefined,{allowName:n=>n==='text-run.json'||n==='trusted-keys.json'}),metadata=await g.json('text-run.json');
  if(metadata.custody!=='external-operator-v1'||Object.hasOwn(metadata,'execution'))throw new Error('protected_custody_required');
  if(typeof trustedKeysPath!=='string'||!isAbsolute(trustedKeysPath)||basename(trustedKeysPath)!=='trusted-keys.json')throw new Error('authoritative_public_trust_required');
  const vault=await makeGuard(dirname(trustedKeysPath),undefined,{allowName:n=>n==='trusted-keys.json'});
  if(dirname(vault.root)!==dirname(g.root)||vault.root===g.root)throw new Error('operator_trust_must_be_external');
  const anchor=await vault.read('trusted-keys.json'),copy=await g.read('trusted-keys.json');
  if(!anchor.equals(copy))throw new Error('public_trust_mismatch');

  const keys=await makeGuard(join(g.root,'keys'),g,{allowName:n=>n==='agent.pem'}),names=await keys.list();
  if(names.length!==1||names[0]!=='agent.pem')throw new Error('unexpected_agent_key_directory');
  const checkout=await realpath(CHECKOUT);
  if(['/usr','/proc','/dev','/sys','/bin','/lib','/lib64','/opt',checkout].some(path=>inside(path,g.root)))throw new Error('run_must_be_outside_mounts');
  const node=await realpath(process.execPath);
  const args=[...base(),'--dir','/app','--dir','/runtime',
    '--ro-bind',join(checkout,'packages'),'/app/packages',
    '--ro-bind',join(checkout,'node_modules'),'/app/node_modules',
    '--ro-bind',node,'/runtime/node',
    '--bind',g.root,'/workspace-run','--ro-bind',join(vault.root,'trusted-keys.json'),'/workspace-run/trusted-keys.json','--chdir','/app'];
  if(entry==='writer'){
    if(stage!==undefined||proposalId||vaultProbe!==undefined)throw new Error('unexpected_writer_arguments');
    args.push('--','/runtime/node','/app/packages/integrations/text/src/stdio-text-writer.mjs','--run-dir','/workspace-run');
  }else{
    // Fixed trusted test helper only; real host launch never accepts a vault path.
    if(!['propose','apply','verify'].includes(stage)||(stage!=='propose'&&!validId(proposalId))||
      typeof vaultProbe!=='string'||!isAbsolute(vaultProbe)||dirname(vaultProbe)!==dirname(g.root)||vaultProbe===g.root)
      throw new Error('invalid_proof_arguments');
    args.push('--dir','/app/tests','--dir','/app/tests/helpers','--ro-bind',
      join(checkout,'tests/helpers/protected-agent-probe.mjs'),'/app/tests/helpers/protected-agent-probe.mjs',
      '--','/runtime/node','/app/tests/helpers/protected-agent-probe.mjs',stage,proposalId,vaultProbe);
  }
  return {command:UN,args};
}

// Fixed disposable SDK test actor launcher. Unlike Phase4A, NO run,
// evidence, key, ledger or trust-file mount is provided to this process.
// Parent pairs its stdio with the external trusted broker's stdio.
export async function brokerActorLaunch({stage,proposalId='',runProbe,vaultProbe}={}){
  if(!probeProtectedIsolation().supported)throw new Error('protected_isolation_unavailable');
  if(!['propose','apply','verify','replay'].includes(stage)||(stage!=='propose'&&!validId(proposalId))||
    typeof runProbe!=='string'||!isAbsolute(runProbe)||typeof vaultProbe!=='string'||!isAbsolute(vaultProbe)||
    dirname(runProbe)!==dirname(vaultProbe)||runProbe===vaultProbe)throw new Error('invalid_broker_actor_proof');
  const checkout=await realpath(CHECKOUT),node=await realpath(process.execPath);
  if(['/usr','/proc','/dev','/sys','/bin','/lib','/lib64','/opt',checkout].some(path=>inside(path,runProbe)||inside(path,vaultProbe)))
    throw new Error('proof_paths_must_be_unmounted');
  return {command:UN,args:[...base(),'--dir','/app','--dir','/runtime',
    '--ro-bind',join(checkout,'packages'),'/app/packages','--ro-bind',join(checkout,'node_modules'),'/app/node_modules',
    '--ro-bind',node,'/runtime/node','--chdir','/app','--dir','/app/tests','--dir','/app/tests/helpers',
    '--ro-bind',join(checkout,'tests/helpers/broker-actor.mjs'),'/app/tests/helpers/broker-actor.mjs',
    '--','/runtime/node','/app/tests/helpers/broker-actor.mjs',stage,proposalId,runProbe,vaultProbe]};
}

// Fixed test-only pilot actor launcher. Credentials and HTTPS client remain
// outside; actor has two crossed MCP tool methods and no host data/network.
export async function pilotActorLaunch({stage,proposalId='',runProbe,vaultProbe,identityProbe,tlsProbe,clientProbe,port}={}){
 if(!probeProtectedIsolation().supported)throw new Error('protected_isolation_unavailable');
 const paths=[runProbe,vaultProbe,identityProbe,tlsProbe,clientProbe];
 if(!['propose','apply'].includes(stage)||(stage==='apply'&&!validId(proposalId))||
    !Number.isInteger(port)||port<1||port>65535||paths.some(p=>typeof p!=='string'||!isAbsolute(p))||
    new Set(paths).size!==5||!paths.every(p=>dirname(p)===dirname(runProbe)))throw new Error('invalid_pilot_actor_proof');
 const checkout=await realpath(CHECKOUT),node=await realpath(process.execPath);
 if(paths.some(p=>['/usr','/proc','/dev','/sys','/bin','/lib','/lib64','/opt',checkout].some(base=>inside(base,p))))throw new Error('proof_paths_must_be_unmounted');
 return {command:UN,args:[...base(),'--dir','/app','--dir','/runtime',
  '--ro-bind',join(checkout,'packages'),'/app/packages','--ro-bind',join(checkout,'node_modules'),'/app/node_modules',
  '--ro-bind',node,'/runtime/node','--chdir','/app','--dir','/app/tests','--dir','/app/tests/helpers',
  '--ro-bind',join(checkout,'tests/helpers/pilot-actor.mjs'),'/app/tests/helpers/pilot-actor.mjs',
  '--','/runtime/node','/app/tests/helpers/pilot-actor.mjs',stage,proposalId,...paths,String(port)]};
}
