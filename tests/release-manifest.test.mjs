import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,mkdir,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createReleaseManifest,verifyReleaseManifest} from '../scripts/release-manifest.mjs';
async function fixture(t){
 const base=await mkdtemp(join(tmpdir(),'receipt-manifest-'));t.after(()=>rm(base,{recursive:true,force:true}));
 await mkdir(join(base,'nested'));await writeFile(join(base,'nested','sample.txt'),'original\n');
 await writeFile(join(base,'package.json'),'{}\n');return base;
}
test('release manifest verifies exact bounded file inventory; tampered/additional files denied',async t=>{
 const base=await fixture(t);await createReleaseManifest(base);assert.equal((await verifyReleaseManifest(base)).verified,true);
 await writeFile(join(base,'nested','sample.txt'),'tampered\n');await assert.rejects(verifyReleaseManifest(base));
 await writeFile(join(base,'nested','sample.txt'),'original\n');await writeFile(join(base,'unexpected.txt'),'x');await assert.rejects(verifyReleaseManifest(base));
});
test('release manifest refuses symlink and path traversal',async t=>{
 const base=await fixture(t);if(process.platform!=='win32'){
  await symlink(join(base,'nested','sample.txt'),join(base,'alias.txt'));await assert.rejects(createReleaseManifest(base));await rm(join(base,'alias.txt'));
 }
 await createReleaseManifest(base);
 const mf=join(base,'release-manifest.json');await writeFile(mf,JSON.stringify({profile:'agent-receipt.local-pilot-release-manifest.v1',files:[{path:'../other',size:1,sha256:'0'.repeat(64)}]}));
 await assert.rejects(verifyReleaseManifest(base));
});
