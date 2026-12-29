import {createAuditReport} from '../packages/integrations/audit/src/report.mjs';
try{
 const [evidenceFlag,evidenceDir,trustFlag,trustedKeysPath,separator,...filenames]=process.argv.slice(2);
 if(evidenceFlag!=='--evidence-dir'||trustFlag!=='--trusted-keys'||separator!=='--')throw new Error();
 const report=await createAuditReport({evidenceDir,trustedKeysPath,filenames});
 console.log(JSON.stringify(report,null,2));
}catch{
 console.error('Audit usage: node cli/audit-summary.mjs --evidence-dir ABSOLUTE --trusted-keys EXTERNAL_ABSOLUTE -- FILE.json [MORE.json]. Only redacted summary output is supported.');
 process.exitCode=2;
}
