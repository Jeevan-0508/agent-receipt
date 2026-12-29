import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {buildScenario} from '../packages/core/src/scenarios.mjs';
import {createAuditReport} from '../packages/integrations/audit/src/report.mjs';
import {parseAuditReport,groupAuditRows,filterAuditRows,MAX_REPORT_BYTES} from '../packages/integrations/audit/src/report-schema.mjs';
async function fixture(t){
 const parent=await mkdtemp(join(tmpdir(),'receipt-audit-'));t.after(()=>rm(parent,{recursive:true,force:true}));
 const evidenceDir=join(parent,'evidence');await mkdir(evidenceDir);const trustedKeysPath=join(parent,'trusted.json');
 const pkg=buildScenario('valid-booking');await writeFile(trustedKeysPath,JSON.stringify(pkg.keyHints));
 await writeFile(join(evidenceDir,'valid.json'),JSON.stringify(pkg));
 const bad=structuredClone(pkg);bad.records[1].payload.action.amountCents=19000;await writeFile(join(evidenceDir,'tampered.json'),JSON.stringify(bad));
 const partial=structuredClone(pkg);partial.records=partial.records.filter(x=>x.payload.kind!=='provider_ack');partial.manifest.recordCount=partial.records.length;await writeFile(join(evidenceDir,'partial.json'),JSON.stringify(partial));
 const unsupported=structuredClone(pkg);unsupported.manifest.profile='unknown.profile';await writeFile(join(evidenceDir,'unsupported.json'),JSON.stringify(unsupported));
 await writeFile(join(evidenceDir,'invalid.json'),'{bad');await writeFile(join(evidenceDir,'big.json'),' '.repeat(1_000_001));
 return {parent,evidenceDir,trustedKeysPath,pkg};
}
test('redacted operator report preserves deterministic dispositions and includes no raw evidence, names or signer keys',async t=>{
 const f=await fixture(t);const report=await createAuditReport({...f,filenames:['valid.json','tampered.json','partial.json','unsupported.json','invalid.json','missing.json','big.json']});
 assert.deepEqual(report.rows.map(r=>r.statuses.overall),['VERIFIED','FAILED','INDETERMINATE','NOT_CHECKED','NOT_CHECKED','NOT_CHECKED','NOT_CHECKED']);
 assert.ok(report.rows.every(r=>r.ledger==='NOT_CHECKED'));
 assert.equal(report.rows[3].error,'unsupported_profile');assert.equal(report.rows[4].error,'invalid_json');assert.equal(report.rows[5].error,'file_unavailable');assert.equal(report.rows[6].error,'package_too_large');
 const output=JSON.stringify(report);for(const x of [f.parent,'valid.json','staywell://','did:receipt:','room-berlin',...Object.values(f.pkg.keyHints)])assert.ok(!output.includes(x));
 assert.deepEqual(parseAuditReport(output),report);
});
test('trust supplied independently; embedded keys or wrong operator trust do not authorize signature',async t=>{
 const f=await fixture(t);const wrong=join(f.parent,'wrong.json');await writeFile(wrong,JSON.stringify(buildScenario('valid-booking').keyHints));
 const report=await createAuditReport({evidenceDir:f.evidenceDir,trustedKeysPath:wrong,filenames:['valid.json']});
 assert.equal(report.rows[0].statuses.overall,'FAILED');
 const inside=join(f.evidenceDir,'trust.json');await writeFile(inside,JSON.stringify(f.pkg.keyHints));
 await assert.rejects(createAuditReport({evidenceDir:f.evidenceDir,trustedKeysPath:inside,filenames:['valid.json']}));
});
test('exact duplicate evidence collapses; same claimed reference distinct content stays visible',async t=>{
 const f=await fixture(t),report=await createAuditReport({...f,filenames:['valid.json','valid.json','tampered.json','missing.json']});
 const grouped=groupAuditRows(report);assert.equal(grouped.length,3);assert.equal(grouped[0].occurrences,2);
 assert.equal(grouped[0].conflict,true);assert.equal(grouped[1].conflict,true);assert.equal(grouped[2].conflict,false);
 assert.equal(filterAuditRows(grouped,{status:'FAILED',profile:'all',search:''}).length,1);
 assert.equal(filterAuditRows(grouped,{status:'all',profile:'all',search:grouped[0].fingerprint.slice(0,12)}).length,1);
});
test('strict import rejects raw fields and false verified or inconsistent duplicate claims',async t=>{
 const f=await fixture(t),report=await createAuditReport({...f,filenames:['valid.json','valid.json']});
 for(const mutate of [
  r=>{r.rows[0].payload='secret';},
  r=>{r.rows[0].statuses.signatures='FAILED';},
  r=>{r.rows[0].findingCounts.secret='raw';},
  r=>{r.rows[1].statuses={...r.rows[1].statuses,overall:'FAILED',integrity:'FAILED',signatures:'FAILED'};},
  r=>{r.rows[0].ledger='VERIFIED';}
 ]){const r=structuredClone(report);mutate(r);assert.throws(()=>parseAuditReport(JSON.stringify(r)));}
 assert.throws(()=>parseAuditReport(' '.repeat(MAX_REPORT_BYTES+1)));
});

test('actual operator CLI outputs only bounded schema and rejects invalid private-key-shaped trust configuration',async t=>{
 const f=await fixture(t),entry=fileURLToPath(new URL('../cli/audit-summary.mjs',import.meta.url));
 const exec=promisify(execFile),args=[entry,'--evidence-dir',f.evidenceDir,'--trusted-keys',f.trustedKeysPath,'--','valid.json','tampered.json'];
 const result=await exec(process.execPath,args),report=parseAuditReport(result.stdout);
 assert.deepEqual(report.rows.map(r=>r.statuses.overall),['VERIFIED','FAILED']);
 assert.equal(result.stderr,'');assert.ok(!result.stdout.includes(f.parent));assert.ok(!result.stdout.includes('staywell://'));
 const invalid=join(f.parent,'invalid-trust.json');await writeFile(invalid,JSON.stringify({principal:'not-a-public-key'}));
 await assert.rejects(exec(process.execPath,[entry,'--evidence-dir',f.evidenceDir,'--trusted-keys',invalid,'--','valid.json']),e=>{
  assert.ok(!e.stderr.includes(f.parent));assert.ok(!e.stderr.includes('not-a-public-key'));return e.code===2;
 });
});
