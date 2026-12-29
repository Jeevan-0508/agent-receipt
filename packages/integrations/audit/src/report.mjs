import {realpath} from 'node:fs/promises';
import {isAbsolute,relative,sep} from 'node:path';
import {createLocalVerifier} from '../../mcp/src/local-verifier.mjs';
import {REPORT_SCHEMA,REPORT_SOURCE,MAX_REPORT_ROWS,DIMENSIONS,KNOWN_FINDINGS,parseAuditReport} from './report-schema.mjs';
const inside=(base,path)=>{const rel=relative(base,path);return rel===''||(rel!=='..'&&!rel.startsWith('..'+sep)&&!isAbsolute(rel));};
export async function createAuditReport({evidenceDir,trustedKeysPath,filenames,mode='operator-import'}={}){
 try{
   if(typeof evidenceDir!=='string'||!isAbsolute(evidenceDir)||typeof trustedKeysPath!=='string'||!isAbsolute(trustedKeysPath)||
      !Array.isArray(filenames)||!filenames.length||filenames.length>MAX_REPORT_ROWS||
      filenames.some(name=>typeof name!=='string'||name.length>256)||!['operator-import','synthetic-sample'].includes(mode))throw new Error();
   const root=await realpath(evidenceDir),trust=await realpath(trustedKeysPath);
   if(inside(root,trust))throw new Error();
   const verifier=await createLocalVerifier({evidenceDir:root,trustedKeysPath:trust});
   const rows=[];
   for(const name of filenames){
     const entry=await verifier.auditFile(name),r=entry.result;
     // A cryptographic verdict without safe report references cannot be displayed as verified.
     const unavailable=r.overall==='VERIFIED'&&(!entry.fingerprint||!entry.packageRef);
     const statuses=Object.fromEntries(DIMENSIONS.map(k=>[k,unavailable?'NOT_CHECKED':r[k]]));
     rows.push({profile:entry.profile,packageRef:entry.packageRef,fingerprint:entry.fingerprint,statuses,ledger:'NOT_CHECKED',
       findingCounts:Object.fromEntries(Object.entries(r.findingCounts).filter(([code,n])=>KNOWN_FINDINGS.has(code)&&Number.isInteger(n)&&n>=1&&n<=1000)),
       error:unavailable?'file_unavailable':r.error??null});
   }
   return parseAuditReport(JSON.stringify({schema:REPORT_SCHEMA,source:REPORT_SOURCE,mode,generatedAt:new Date().toISOString(),trustRef:verifier.trustReference(),rows}));
 }catch{throw new Error('Audit summary could not be generated: check explicit evidence directory, independent external public trust file, selected JSON filenames and report limits.');}
}
