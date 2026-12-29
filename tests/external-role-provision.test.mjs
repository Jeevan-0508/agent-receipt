import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,mkdir,readdir,readFile,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {generateSigner} from '../packages/core/src/index.mjs';
import {TEXT_ROLES} from '../packages/core/src/text-profile.mjs';
import * as workflow from '../packages/integrations/text/src/workflow.mjs';
import * as service from '../packages/integrations/pilot/src/service.mjs';
test('external role provision is pinned public only, and local writer cannot silently fall back',async t=>{
 if(process.platform!=='linux'){t.skip('protected Linux broker');return;}
 const base=await mkdtemp(join(tmpdir(),'receipt-external-role-test-'));t.after(()=>rm(base,{force:true,recursive:true}));
 const root=join(base,'run'),vault=join(base,'vault'),identityDir=join(base,'identity');
 const trust=Object.fromEntries(Object.values(TEXT_ROLES).map(id=>[id,generateSigner(id).publicKey]));
 await workflow.initializeExternalBrokerWorkspace(root,['README.md'],vault,trust);
 await service.initializeExternalPilotIdentity(identityDir,generateSigner('pilot-attribution').publicKey);
 assert.deepEqual(await readdir(join(root,'keys')),[]);assert.deepEqual(await readdir(vault),['trusted-keys.json']);assert.deepEqual(await readdir(identityDir),['attribution-public.json']);
 assert.deepEqual(JSON.parse(await readFile(join(root,'trusted-keys.json'),'utf8')),trust);
 assert.equal(JSON.parse(await readFile(join(root,'text-run.json'),'utf8')).signerMode,'external-roles-v1');
 await assert.rejects(workflow.createBrokerWriter(root,join(vault,'trusted-keys.json')));
});
