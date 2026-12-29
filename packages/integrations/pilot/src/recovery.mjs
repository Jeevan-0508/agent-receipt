import {mkdir,lstat,chmod,realpath} from 'node:fs/promises';
import {dirname,basename,join,isAbsolute} from 'node:path';
import {sha256} from '../../../core/src/index.mjs';
import {makeGuard,jsonBytes} from '../../coding/src/files.mjs';
import {verifySignedSnapshot} from '../../audit/src/snapshot-verify.mjs';
import {initializeBrokerWorkspace} from '../../text/src/workflow.mjs';
import {initializePilotIdentity} from './service.mjs';
import {initializePilotAuditKey} from './snapshot-key.mjs';
import {validatePilotConfig} from './config.mjs';
async function absent(path){try{await lstat(path);return false;}catch(e){if(e.code==='ENOENT')return true;throw e;}}
export async function recoverPilotHistory({snapshotText,anchorText,archiveDir,fresh,targets}={}){
 if(process.platform!=='linux'||process.getuid?.()===0||typeof archiveDir!=='string'||!isAbsolute(archiveDir))throw new Error('invalid_recovery_config');
 const historical=await verifySignedSnapshot(snapshotText,anchorText);
 validatePilotConfig(fresh);
 // The local-key recovery helper cannot independently provision a remote key
 // and new run-scoped anchor. Reject before creating any archive or new state.
 if(Object.hasOwn(fresh,'auditTransit'))throw new Error('external_audit_recovery_requires_manual_provision');
 if(!fresh.auditAnchorPath||!Array.isArray(targets)||targets.length<1||targets.length>16||!targets.every(n=>typeof n==='string'&&n.length<=85&&/^[A-Za-z0-9][A-Za-z0-9._-]*\.(md|txt)$/.test(n)&&!/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])\./i.test(n))||new Set(targets.map(n=>n.toLowerCase())).size!==targets.length)throw new Error('invalid_recovery_targets');
 const dirs=[archiveDir,fresh.root,fresh.operatorKeyDir,fresh.identityDir,dirname(fresh.auditAnchorPath)];
 const parent=await realpath(dirname(fresh.root)),normalized=await Promise.all(dirs.map(async p=>join(await realpath(dirname(p)),basename(p))));
 if(new Set(normalized).size!==dirs.length||!normalized.every(p=>dirname(p)===parent)||!(await Promise.all(normalized.map(absent))).every(Boolean))throw new Error('fresh_paths_required');
 // Archive ONLY already verified redacted historical statement, no trust file
 // (independently pinned by operator), no raw receipt, grant, ledger or key.
 const [history]=normalized;await mkdir(history,{mode:0o700});
 const g=await makeGuard(history,undefined,{allowName:n=>['historical-snapshot.json','historical-manifest.json'].includes(n)});
 await g.createExclusive('historical-snapshot.json',Buffer.from(snapshotText),{durableDirectory:true});
 const manifest={profile:'agent-receipt.historical-archive.v1',snapshotSha256:sha256(Buffer.from(snapshotText)),historicalScope:historical.payload.scope,restorePolicy:'READ_ONLY_HISTORY_NEW_RUN_ONLY'};
 await g.createExclusive('historical-manifest.json',jsonBytes(manifest),{durableDirectory:true});
 for(const name of ['historical-snapshot.json','historical-manifest.json'])await chmod(join(history,name),0o400);
 await chmod(history,0o500);
 // Fresh state, no copying or restoring active grants, approvals, ledger, or keys.
 await initializeBrokerWorkspace(fresh.root,targets,fresh.operatorKeyDir);
 await initializePilotIdentity(fresh.identityDir);
 await mkdir(dirname(fresh.auditAnchorPath),{mode:0o700});
 await initializePilotAuditKey(fresh);
 return {archived:true,newRun:true,policy:'READ_ONLY_HISTORY_NEW_RUN_ONLY'};
}
