import jcs from 'canonicalize';
export const SNAPSHOT_PROFILE='agent-receipt.pilot-audit-snapshot.v1';
export const SNAPSHOT_VERSION='1';
export const SNAPSHOT_SIGNER='pilot-audit-snapshot';
export const MAX_SNAPSHOT_BYTES=128_000,MAX_SNAPSHOT_ROWS=32,MAX_SNAPSHOT_ANCHOR_BYTES=4096;
const status=['VERIFIED','FAILED','INDETERMINATE','NOT_CHECKED'];
const dispositions=['overall','integrity','signatures','authorization','outcome','completeness','identityAttribution','revocationAttribution','ledger'];
const baseFields=['proposalRef','actionRef','receiptRef',...dispositions,'grantState'];
const finalFields=[...baseFields,'duplicate','conflict','pilotOverall'];
const hex=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const nullable=s=>s===null||hex(s);
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).sort().join(',')===[...keys].sort().join(',');
const scopeValid=s=>exact(s,['issuerRef','tenantRef','runRef'])&&Object.values(s).every(hex);
const iso=s=>typeof s==='string'&&Number.isFinite(Date.parse(s))&&new Date(Date.parse(s)).toISOString()===s;
const b64=(s,n)=>typeof s==='string'&&s.length===n&&/^[A-Za-z0-9_-]+$/.test(s);
function invalid(){throw new Error('invalid_signed_audit_snapshot');}
function bounded(text,max){if(typeof text!=='string'||new TextEncoder().encode(text).length>max)invalid();return JSON.parse(text);}
function validBase(r){
 if(!exact(r,baseFields)||!hex(r.proposalRef)||!nullable(r.actionRef)||!nullable(r.receiptRef)||!dispositions.every(k=>status.includes(r[k]))||
   !['ABSENT','PRESENT_VALID','PRESENT_INVALID','REVOKED','NOT_CHECKED'].includes(r.grantState))return false;
 const checks=['integrity','signatures','authorization','outcome','completeness'].map(k=>r[k]);
 const reduced=checks.includes('FAILED')?'FAILED':checks.every(x=>x==='VERIFIED')?'VERIFIED':checks.every(x=>x==='NOT_CHECKED')?'NOT_CHECKED':'INDETERMINATE';
 if(r.overall!==reduced||r.signatures!==r.integrity||!['VERIFIED','NOT_CHECKED'].includes(r.ledger)||!['VERIFIED','NOT_CHECKED'].includes(r.identityAttribution)||!['VERIFIED','NOT_CHECKED'].includes(r.revocationAttribution)||(r.ledger==='VERIFIED'&&!['VERIFIED','INDETERMINATE'].includes(r.overall)))return false;
 if(r.overall==='VERIFIED'&&(!r.actionRef||!r.receiptRef||!['integrity','signatures','authorization','outcome','completeness','ledger'].every(k=>r[k]==='VERIFIED')||r.grantState!=='PRESENT_VALID'))return false;
 if(r.overall==='INDETERMINATE'&&(!r.actionRef||!r.receiptRef||r.ledger!=='VERIFIED'||r.grantState!=='PRESENT_VALID'))return false;
 if(r.identityAttribution==='VERIFIED'&&(!r.actionRef||!r.receiptRef||r.overall!=='VERIFIED'||r.ledger!=='VERIFIED'))return false;
 if(r.revocationAttribution==='VERIFIED'&&r.grantState!=='REVOKED')return false;
 if(r.ledger==='VERIFIED'&&r.grantState!=='PRESENT_VALID')return false;
 return true;
}
export function markSnapshotRows(rows){
 if(!Array.isArray(rows)||!rows.length||rows.length>MAX_SNAPSHOT_ROWS||!rows.every(validBase))invalid();
 const variants=rows.map(r=>jcs(r));
 return rows.map((r,i)=>{
  const duplicate=variants.filter(v=>v===variants[i]).length>1;
  const conflict=rows.some((v,j)=>v.proposalRef===r.proposalRef&&variants[j]!==variants[i]);
  const pilotOverall=r.overall==='FAILED'?'FAILED':r.overall==='NOT_CHECKED'?'NOT_CHECKED':r.overall==='VERIFIED'&&r.identityAttribution==='VERIFIED'&&r.ledger==='VERIFIED'&&!conflict?'VERIFIED':'INDETERMINATE';
  return {...r,duplicate,conflict,pilotOverall};
 });
}
export function parseSnapshot(text){
 const e=bounded(text,MAX_SNAPSHOT_BYTES);
 if(!exact(e,['payload','signer','alg','signature','digest'])||e.signer!==SNAPSHOT_SIGNER||e.alg!=='Ed25519'||!b64(e.signature,86)||!hex(e.digest))invalid();
 const p=e.payload;
 if(!exact(p,['id','profile','version','generatedAt','scope','rows'])||p.profile!==SNAPSHOT_PROFILE||p.version!==SNAPSHOT_VERSION||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(p.id)||!iso(p.generatedAt)||!scopeValid(p.scope)||
    !Array.isArray(p.rows)||!p.rows.every(r=>exact(r,finalFields)))invalid();
 const base=p.rows.map(r=>Object.fromEntries(baseFields.map(k=>[k,r[k]])));
 if(jcs(markSnapshotRows(base))!==jcs(p.rows))invalid();
 return e;
}
export function parseSnapshotAnchor(text){
 const a=bounded(text,MAX_SNAPSHOT_ANCHOR_BYTES);
 if(!exact(a,['profile','version','signer','publicKey','scope'])||a.profile!=='agent-receipt.audit-anchor.v1'||a.version!==SNAPSHOT_VERSION||a.signer!==SNAPSHOT_SIGNER||!b64(a.publicKey,59)||!scopeValid(a.scope))invalid();
 return a;
}
function decode(s){
 const raw=atob(s.replaceAll('-','+').replaceAll('_','/'));
 const out=Uint8Array.from(raw,c=>c.charCodeAt(0));
 if(btoa(raw).replaceAll('+','-').replaceAll('/','_').replaceAll('=','')!==s)invalid();
 return out;
}
// Browser/Node WebCrypto deterministic snapshot authentication. Does not
// re-verify underlying receipts, or claim current service/ledger/issuer truth.
export async function authenticateSnapshot(snapshotText,anchorText,cryptoProvider=globalThis.crypto){
 const e=parseSnapshot(snapshotText),a=parseSnapshotAnchor(anchorText);
 if(jcs(e.payload.scope)!==jcs(a.scope)||!cryptoProvider?.subtle)invalid();
 const bytes=new TextEncoder().encode(jcs(e.payload)),hash=new Uint8Array(await cryptoProvider.subtle.digest('SHA-256',bytes));
 const digest=Array.from(hash,n=>n.toString(16).padStart(2,'0')).join('');
 if(digest!==e.digest)invalid();
 const key=await cryptoProvider.subtle.importKey('spki',decode(a.publicKey),{name:'Ed25519'},false,['verify']);
 if(!await cryptoProvider.subtle.verify('Ed25519',key,decode(e.signature),bytes))invalid();
 return {authenticated:true,payload:e.payload};
}
