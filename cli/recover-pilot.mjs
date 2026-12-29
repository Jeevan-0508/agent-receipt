import {isAbsolute,dirname,basename} from 'node:path';
import {makeGuard} from '../packages/integrations/coding/src/files.mjs';
import {recoverPilotHistory} from '../packages/integrations/pilot/src/recovery.mjs';
import {MAX_SNAPSHOT_BYTES,MAX_SNAPSHOT_ANCHOR_BYTES} from '../packages/integrations/audit/src/snapshot-schema.mjs';
async function read(path,max){
 if(typeof path!=='string'||!isAbsolute(path))throw new Error('absolute_path_required');
 const guard=await makeGuard(dirname(path),undefined,{allowName:n=>n===basename(path)});
 return new TextDecoder('utf-8',{fatal:true}).decode(await guard.read(basename(path),max));
}
try{
 const [snapFlag,snapshot,anchorFlag,anchor,archiveFlag,archiveDir,configFlag,config,targetsFlag,targets,...rest]=process.argv.slice(2);
 if(snapFlag!=='--historical-snapshot'||anchorFlag!=='--trusted-anchor'||archiveFlag!=='--archive-dir'||configFlag!=='--fresh-config'||targetsFlag!=='--targets'||!targets||rest.length)throw new Error('invalid_arguments');
 console.log(JSON.stringify(await recoverPilotHistory({snapshotText:await read(snapshot,MAX_SNAPSHOT_BYTES),anchorText:await read(anchor,MAX_SNAPSHOT_ANCHOR_BYTES),archiveDir,fresh:JSON.parse(await read(config,32_000)),targets:targets.split(',')})));
}catch{console.error('Recovery stopped. Check independent snapshot trust and completely fresh paths. Preserve/quarantine any partial provision; never restore active grants or retry blindly.');process.exitCode=2;}
