import {mkdir,copyFile,readdir,lstat} from 'node:fs/promises';
import {dirname,join,resolve,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createReleaseManifest,verifyReleaseManifest} from './release-manifest.mjs';
const source=fileURLToPath(new URL('../',import.meta.url));
const [flag,out,...rest]=process.argv.slice(2);
if(flag!=='--out'||!isAbsolute(out)||rest.length)throw new Error('explicit_absolute_output_required');
const dest=resolve(out);
if(dest===source||dest.startsWith(source))throw new Error('output_must_be_outside_checkout');
await mkdir(dest,{mode:0o700});
async function file(src,target=src){
 const from=join(source,src),to=join(dest,target),st=await lstat(from);
 if(!st.isFile()||st.isSymbolicLink())throw new Error('invalid_release_input');
 await mkdir(dirname(to),{recursive:true});await copyFile(from,to);
}
async function tree(src){
 const dir=join(source,src);
 for(const entry of (await readdir(dir)).sort()){
  const p=src+'/'+entry,st=await lstat(join(source,p));
  if(st.isDirectory()&&!st.isSymbolicLink())await tree(p);
  else if(st.isFile()&&!st.isSymbolicLink()&&/\.(mjs|json)$/.test(entry))await file(p);
  else throw new Error('unexpected_release_tree_entry');
 }
}
for(const name of ['package.json','package-lock.json','sbom.cdx.json','dependency-inventory.json'])await file('release/runtime/'+name,name);
for(const name of ['README.md','pilot-config.example.json','agent-receipt-pilot.service.example'])await file('release/'+name,name);
for(const name of ['LICENSE','SECURITY.md'])await file(name);
for(const dir of ['packages/core/src','packages/integrations','cli','schemas/v0.1'])await tree(dir);
for(const name of ['scripts/release-manifest.mjs','tests/pilot-tls.test.mjs','tests/helpers/pilot-issuer.mjs','tests/helpers/pilot-tls-fixture.mjs','tests/helpers/pilot-actor.mjs','tests/helpers/keycloak-local.mjs','tests/keycloak-oidc.proof.mjs','tests/keycloak-mfa.proof.mjs','tests/openbao-transit.proof.mjs','tests/pilot-agent-bridge.test.mjs','tests/pilot-session-binding.test.mjs','tests/pilot-provider-readiness.test.mjs'])await file(name);
for(const name of ['LOCAL_PILOT_SERVICE','LOCAL_DEPLOYMENT_REFERENCE','SIGNED_PILOT_AUDIT_SNAPSHOT','PILOT_RECOVERY_AND_READINESS','KEYCLOAK_INTEGRATION_PROOF','KEYCLOAK_LIVE_INTROSPECTION','EXTERNAL_AUDIT_SIGNING','EXTERNAL_PILOT_HANDOFF','RELEASE_CANDIDATE_CHECKLIST','PROTECTED_BROKER_LEDGER','THREAT_MODEL','TRUST_BOUNDARIES','HOST_VALIDATION_2026-12-28','EXTERNAL_SECURITY_REVIEW_HANDOFF','SECURITY_REVIEW_GUIDE','ROADMAP'])await file('docs/'+name+'.md');
await file('docs/superpowers/specs/2026-12-28-step-up-design.md');
await file('docs/superpowers/specs/2026-12-28-external-roles-design.md');
await file('docs/superpowers/specs/2026-12-28-pilot-agent-bridge-design.md');
await file('apps/web/dist/audit.html','audit.html');
 for(const name of ['react','react-dom','scheduler','canonicalize'])await file('node_modules/'+name+'/LICENSE','licenses/browser/'+name+'-LICENSE');
 await file('node_modules/vite/LICENSE.md','licenses/browser/vite-LICENSE.md');
const manifest=await createReleaseManifest(dest);console.log(JSON.stringify(await verifyReleaseManifest(dest)));console.log('Bundle contains '+manifest.files.length+' tracked/explicit-build inputs; no credentials or dependencies.');
