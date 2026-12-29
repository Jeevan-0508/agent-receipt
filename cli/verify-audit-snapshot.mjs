import {isAbsolute,dirname,basename} from 'node:path';
import {makeGuard} from '../packages/integrations/coding/src/files.mjs';
import {verifySignedSnapshot} from '../packages/integrations/audit/src/snapshot-verify.mjs';
import {MAX_SNAPSHOT_BYTES,MAX_SNAPSHOT_ANCHOR_BYTES} from '../packages/integrations/audit/src/snapshot-schema.mjs';
async function read(path,max){
 if(!isAbsolute(path))throw new Error('absolute_path_required');
 const g=await makeGuard(dirname(path),undefined,{allowName:n=>n===basename(path)});
 return new TextDecoder('utf-8',{fatal:true}).decode(await g.read(basename(path),max));
}
try{
 const [flag,snapshot,anchorFlag,anchor,...rest]=process.argv.slice(2);
 if(flag!=='--snapshot'||anchorFlag!=='--trusted-anchor'||!snapshot||!anchor||rest.length||snapshot===anchor)throw new Error('invalid_arguments');
 const result=await verifySignedSnapshot(await read(snapshot,MAX_SNAPSHOT_BYTES),await read(anchor,MAX_SNAPSHOT_ANCHOR_BYTES));
 console.log(JSON.stringify({authenticated:true,meaning:'historical_service_snapshot_only',payload:result.payload},null,2));
}catch{console.error('Signed audit snapshot authentication failed. Check strict schema, independent pinned scope/public key and bounded input.');process.exitCode=2;}
