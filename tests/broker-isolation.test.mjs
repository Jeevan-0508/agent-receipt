import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,readFile,readdir,access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {probeProtectedIsolation,brokerActorLaunch} from '../packages/integrations/text/src/protected-launch.mjs';
const exec=promisify(execFile);
const CLI=fileURLToPath(new URL('../cli/text-preview.mjs',import.meta.url));
const BROKER=fileURLToPath(new URL('../packages/integrations/text/src/stdio-broker.mjs',import.meta.url));
async function operator(root,command,extra=[]){const r=await exec(process.execPath,[CLI,command,'--run-dir',root,...extra]);return JSON.parse(r.stdout);}
function waitExit(child){return new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',(code,signal)=>resolve({code,signal}));});}
async function fixture(t){
 const capability=probeProtectedIsolation();if(!capability.supported){t.skip(capability.reason);return null;}
 const parent=await mkdtemp(join(tmpdir(),'receipt-broker-proof-'));t.after(()=>rm(parent,{recursive:true,force:true}));
 const root=join(parent,'run'),vault=join(parent,'vault');await operator(root,'init-broker',['--targets','README.md','--operator-key-dir',vault]);
 const target=join(root,'workspace','README.md');await writeFile(target,'Before\n');
 return {root,vault,target,anchor:join(vault,'trusted-keys.json')};
}
async function paired(f,stage,id=''){
 const launch=await brokerActorLaunch({stage,proposalId:id,runProbe:f.root,vaultProbe:f.vault});
 const broker=spawn(process.execPath,[BROKER,'--run-dir',f.root,'--trusted-keys',f.anchor],{stdio:['pipe','pipe','pipe']});
 const actor=spawn(launch.command,launch.args,{stdio:['pipe','pipe','pipe'],env:{...process.env,PHASE4B_HOST_SENTINEL:'synthetic-host-env-value'}});
 let actorReport='',brokerError='';
 actor.stderr.setEncoding('utf8');actor.stderr.on('data',d=>{actorReport+=d;});
 broker.stderr.setEncoding('utf8');broker.stderr.on('data',d=>{brokerError+=d;});
 broker.stdin.on('error',()=>{});actor.stdin.on('error',()=>{});
 // Actor stdout is ONLY MCP protocol. No host paths or command API are exposed.
 actor.stdout.pipe(broker.stdin);broker.stdout.pipe(actor.stdin);
 const finished=waitExit(actor);let timer;
 try{
  const result=await Promise.race([finished,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('paired_actor_timeout')),30_000);})]);
  assert.equal(result.code,0,`Confined SDK actor failed: ${actorReport.slice(0,2000)} / ${brokerError.slice(0,500)}`);
  return JSON.parse(actorReport);
 }finally{clearTimeout(timer);actor.kill();broker.kill();actor.stdin.destroy();broker.stdin.destroy();}
}
test('real confined SDK actor can only cross broker stdio: cannot access key, ledger or target; exact human approval applies once, separate observation verifies',async t=>{
 const f=await fixture(t);if(!f)return;
 const first=await paired(f,'propose');
 assert.equal(first.boundary,'BROKER_BOUNDARY_PASSED');assert.equal(first.proposal.status,'AWAITING_HUMAN_REVIEW');
 assert.equal(first.unauthorized.overall,'NOT_CHECKED');assert.equal(await readFile(f.target,'utf8'),'Before\n');
 assert.deepEqual(await readdir(join(f.root,'ledger')),[]);
 const id=first.proposal.proposalId,review=await operator(f.root,'review',['--proposal-id',id,'--operator-key-dir',f.vault]);
 await operator(f.root,'approve',['--proposal-id',id,'--review-digest',review.reviewDigest,'--operator-key-dir',f.vault]);
 const applied=await paired(f,'apply',id);
 assert.equal(applied.boundary,'BROKER_BOUNDARY_PASSED');
 assert.equal(applied.results.filter(r=>r.overall==='INDETERMINATE').length,1);assert.equal(applied.results.filter(r=>r.overall==='NOT_CHECKED').length,1);
 assert.equal(applied.replay.overall,'NOT_CHECKED');assert.equal(applied.partial.overall,'INDETERMINATE');
 assert.equal(await readFile(f.target,'utf8'),'After through protected broker\n');
 assert.ok(await readFile(join(f.root,'ledger',`consumed-${id}.json`),'utf8'));
 assert.equal((await operator(f.root,'observe-after',['--proposal-id',id,'--operator-key-dir',f.vault])).overall,'VERIFIED');
 const final=await paired(f,'verify',id);assert.equal(final.boundary,'BROKER_BOUNDARY_PASSED');assert.equal(final.result.overall,'VERIFIED');assert.equal(final.result.signatures,'VERIFIED');
 // Trusted harness restores pre-state after observing, then restarts broker.
 await writeFile(f.target,'Before\n');const replay=await paired(f,'replay',id);
 assert.equal(replay.result.overall,'NOT_CHECKED');assert.equal(await readFile(f.target,'utf8'),'Before\n');
});
test('oversized stdio frame cannot result in protected target write or ledger reservation',async t=>{
 const f=await fixture(t);if(!f)return;
 const broker=spawn(process.execPath,[BROKER,'--run-dir',f.root,'--trusted-keys',f.anchor],{stdio:['pipe','pipe','pipe']});
 broker.stdin.on('error',()=>{});let stdout='';broker.stdout.on('data',d=>stdout+=d.toString());broker.stderr.resume();
 const valid=JSON.stringify({jsonrpc:'2.0',id:9876,method:'initialize',params:{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'probe',version:'1'}}});
 broker.stdin.end('x'.repeat(140_000)+'\n'+valid+'\n');
 let timer;try{await Promise.race([waitExit(broker),new Promise(resolve=>{timer=setTimeout(resolve,2000);})]);}finally{clearTimeout(timer);broker.kill();}
 assert.ok(!stdout.includes('9876'));
 assert.equal(await readFile(f.target,'utf8'),'Before\n');assert.deepEqual(await readdir(join(f.root,'ledger')),[]);
});
