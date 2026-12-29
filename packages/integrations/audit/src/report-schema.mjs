export const REPORT_SCHEMA='agent-receipt.audit-summary.v1';
export const REPORT_SOURCE='agent-receipt-local-node-v1';
export const MAX_REPORT_BYTES=1_000_000;
export const MAX_REPORT_ROWS=100;
export const STATUS_VALUES=Object.freeze(['VERIFIED','FAILED','INDETERMINATE','NOT_CHECKED']);
export const DIMENSIONS=Object.freeze(['overall','integrity','signatures','authorization','outcome','completeness']);
export const PROFILES=Object.freeze(['booking-demo','coding-preview','text-workspace','unsupported']);
export const PROFILE_LABELS=Object.freeze({'booking-demo':'Booking demo','coding-preview':'Coding fixture','text-workspace':'Text workspace','unsupported':'Unknown / unsupported'});
const ERRORS=new Set(['invalid_filename','file_unavailable','package_too_large','invalid_json','unsupported_profile']);
const HEX=/^[0-9a-f]{64}$/;
export const KNOWN_FINDINGS=new Set([
 'action-type-mismatch','algorithm-rejected','amount-limit-exceeded','amount-within-limit','approval-binding-failed','approval-bound','approval-missing',
 'authority-active','authority-revoked','authorization-signature-invalid','authorization-signer-mismatch','currency-mismatch','delegation-not-allowed',
 'delegation-signature-invalid','delegation-too-deep','delegation-widens-scope','delegation-within-scope','digest-mismatch','duplicate-event-id','endpoint-allowed','endpoint-not-allowed',
 'execution-missing','execution-signer-mismatch','invalid-amount','malformed-authorization','malformed-constraints','malformed-package','malformed-record',
 'outside-validity-window','resource-match','resource-mismatch','revocation-unknown','signature-invalid','signature-valid','untrusted-signer','within-validity-window',
 ...['coding','text'].flatMap(prefix=>['approval-invalid','approval-scope-invalid','evidence-bound','execution-failed','execution-missing','execution-not-authorized','execution-output-invalid','observation-mismatch','observer-missing','package-invalid','record-invalid'].map(code=>prefix+'-'+code))
]);
const exact=(obj,keys)=>obj!==null&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).length===keys.length&&keys.every(k=>Object.hasOwn(obj,k));
const hexOrNull=value=>value===null||(typeof value==='string'&&HEX.test(value));
function validTimestamp(value){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value))return false;
 const n=Date.parse(value);return Number.isFinite(n)&&new Date(n).toISOString()===value;
}
function fail(){throw new Error('Invalid redacted audit summary. Import only the bounded local verifier summary format.');}
function validCombination(statuses){
 if(!exact(statuses,DIMENSIONS)||DIMENSIONS.some(k=>!STATUS_VALUES.includes(statuses[k])))return false;
 const checks=DIMENSIONS.slice(1).map(k=>statuses[k]);
 if(statuses.overall==='VERIFIED')return checks.every(x=>x==='VERIFIED');
 if(statuses.overall==='FAILED')return checks.includes('FAILED');
 if(statuses.overall==='INDETERMINATE')return !checks.includes('FAILED')&&checks.includes('INDETERMINATE');
 return checks.every(x=>x==='NOT_CHECKED');
}
export function parseAuditReport(input){
 if(typeof input!=='string'||input.length>MAX_REPORT_BYTES||new TextEncoder().encode(input).byteLength>MAX_REPORT_BYTES)fail();
 let raw;try{raw=JSON.parse(input);}catch{fail();}
 if(!exact(raw,['schema','source','mode','generatedAt','trustRef','rows'])||raw.schema!==REPORT_SCHEMA||raw.source!==REPORT_SOURCE||
    !['operator-import','synthetic-sample'].includes(raw.mode)||!validTimestamp(raw.generatedAt)||typeof raw.trustRef!=='string'||!HEX.test(raw.trustRef)||
    !Array.isArray(raw.rows)||raw.rows.length<1||raw.rows.length>MAX_REPORT_ROWS)fail();
 const fingerprints=new Map();
 const rows=raw.rows.map(row=>{
   if(!exact(row,['profile','packageRef','fingerprint','statuses','ledger','findingCounts','error'])||!PROFILES.includes(row.profile)||
      !hexOrNull(row.packageRef)||!hexOrNull(row.fingerprint)||!validCombination(row.statuses)||row.ledger!=='NOT_CHECKED'||
      !row.findingCounts||typeof row.findingCounts!=='object'||Array.isArray(row.findingCounts)||
      Object.keys(row.findingCounts).length>64||
      Object.entries(row.findingCounts).some(([code,n])=>!KNOWN_FINDINGS.has(code)||!Number.isInteger(n)||n<1||n>1000)||
      !(row.error===null||ERRORS.has(row.error)))fail();
   if((row.statuses.overall==='NOT_CHECKED')!==(row.error!==null))fail();
   if(row.statuses.overall==='VERIFIED'&&(row.profile==='unsupported'||!row.fingerprint||!row.packageRef))fail();
   if(row.profile==='unsupported'&&row.statuses.overall!=='NOT_CHECKED')fail();
   if(row.packageRef&&!row.fingerprint)fail();
   const clean={profile:row.profile,packageRef:row.packageRef,fingerprint:row.fingerprint,
      statuses:Object.fromEntries(DIMENSIONS.map(k=>[k,row.statuses[k]])),ledger:'NOT_CHECKED',
      findingCounts:Object.fromEntries(Object.entries(row.findingCounts).sort(([a],[b])=>a.localeCompare(b))),error:row.error};
   if(clean.fingerprint){
     const key=JSON.stringify(clean);
     if(fingerprints.has(clean.fingerprint)&&fingerprints.get(clean.fingerprint)!==key)fail();
     fingerprints.set(clean.fingerprint,key);
   }
   return clean;
 });
 return {schema:REPORT_SCHEMA,source:REPORT_SOURCE,mode:raw.mode,generatedAt:raw.generatedAt,trustRef:raw.trustRef,rows};
}
export function groupAuditRows(report){
 const entries=[],byFingerprint=new Map(),claimed=new Map();
 for(const [index,row] of report.rows.entries()){
   if(row.fingerprint&&byFingerprint.has(row.fingerprint)){byFingerprint.get(row.fingerprint).occurrences++;continue;}
   const item={...row,rowKey:row.fingerprint??'unreadable-'+index,occurrences:1,conflict:false,inputNumber:index+1};
   entries.push(item);
   if(row.fingerprint)byFingerprint.set(row.fingerprint,item);
   if(row.packageRef&&row.fingerprint){const group=claimed.get(row.packageRef)??[];group.push(item);claimed.set(row.packageRef,group);}
 }
 for(const group of claimed.values())if(group.length>1)for(const item of group)item.conflict=true;
 return entries;
}
export function filterAuditRows(rows,{status='all',profile='all',search='',conflictOnly=false}={}){
 const q=search.trim().toLowerCase();
 return rows.filter(r=>(status==='all'||r.statuses.overall===status)&&(profile==='all'||r.profile===profile)&&(!conflictOnly||r.conflict)&&
  (!q||[r.fingerprint,r.packageRef,r.profile,PROFILE_LABELS[r.profile],r.statuses.overall,r.statuses.overall.replaceAll('_',' '),r.error,...Object.keys(r.findingCounts),...Object.keys(r.findingCounts).map(code=>code.replaceAll('-',' '))].some(v=>typeof v==='string'&&v.toLowerCase().includes(q))));
}
