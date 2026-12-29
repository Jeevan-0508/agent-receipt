// Confines only this MCP writer and its descendants. It does not confine
// the parent Codex/Claude process or unrelated tools.
import {spawn} from 'node:child_process';
import {protectedLaunch} from '../packages/integrations/text/src/protected-launch.mjs';
try{
 const [flag,root,trustFlag,publicTrust,...rest]=process.argv.slice(2);
 if(flag!=='--run-dir'||!root||trustFlag!=='--trusted-keys'||!publicTrust||rest.length)throw new Error('invalid_arguments');
 const launch=await protectedLaunch(root,{trustedKeysPath:publicTrust});
 const child=spawn(launch.command,launch.args,{stdio:'inherit'});
 child.once('error',()=>{console.error('Protected writer launch failed. No unconfined fallback.');process.exitCode=2;});
 child.once('exit',(code,signal)=>{process.exitCode=code??(signal?2:0);});
}catch{console.error('Protected writer unavailable. Check rootless Linux isolation and protected run configuration. No unconfined fallback.');process.exitCode=2;}
