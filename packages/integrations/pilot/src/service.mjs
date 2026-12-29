import http from 'node:http';
import https from 'node:https';
import {performance} from 'node:perf_hooks';
import {mkdir,realpath,lstat} from 'node:fs/promises';
import {dirname,join,isAbsolute} from 'node:path';
import {TextDecoder} from 'node:util';
import {createPrivateKey,createPublicKey,randomBytes} from 'node:crypto';
import {z} from 'zod';
import {generateSigner,signRecord,verifyRecord,sha256,STATUS} from '../../../core/src/index.mjs';
import {validId} from '../../../core/src/text-profile.mjs';
import {makeGuard,jsonBytes} from '../../coding/src/files.mjs';
import {createBrokerWriter,reviewTextProposal,approveTextProposal,observeTextAfter,revokeBrokerApproval,inspectPilotBinding,inspectBrokerReconciliation} from '../../text/src/workflow.mjs';
import {createPilotAuth} from './auth.mjs';
import {createOnlineIntrospector} from './introspection.mjs';
import {createSnapshotSigner} from './snapshot-key.mjs';
import {validateAuditTransit} from './transit-audit.mjs';
import {validateRoleTransit,createExternalRoleProviders} from './transit-roles.mjs';
const ID='pilot-attribution',PROFILE='agent-receipt.pilot-attribution.v1';
const stages={propose:'agent',prepare:'observer',preview:'principal',approve:'principal',apply:'agent',observe:'observer',revoke:'principal','approve-attempt':'principal','apply-attempt':'agent','observe-attempt':'observer','revoke-attempt':'principal'};
const allowedName=n=>['attribution.pem','attribution-public.json'].includes(n)||/^[0-9a-f-]{36}-(propose|prepare|preview|approve|apply|observe|revoke|approve-attempt|apply-attempt|observe-attempt|revoke-attempt)\.json$/.test(n);
const hex=/^[a-f0-9]{64}$/;
const strict=z.strictObject;
const id=z.string().refine(validId),digest=z.string().regex(hex);
const routes={
 propose:['agent',strict({filename:z.string().min(1).max(85),operation:z.enum(['create','replace']),text:z.string().max(16384)})],
 prepare:['observer',strict({proposalId:id})],preview:['principal',strict({proposalId:id})],
 approve:['principal',strict({proposalId:id,reviewDigest:digest,challenge:z.string().regex(/^[0-9a-f]{48}$/)})],apply:['agent',strict({proposalId:id})],
 observe:['observer',strict({proposalId:id})],revoke:['principal',strict({proposalId:id,approvalDigest:digest})],
 audit:['audit',strict({proposalId:id})],'audit-snapshot':['audit',strict({proposalIds:z.array(id).min(1).max(32)})],availability:['audit',strict({})],readiness:['audit',strict({})]
};
const requireOk=x=>{if(!x)throw new Error('conflict');};
export async function initializePilotIdentity(dir){
 if(process.platform!=='linux'||!isAbsolute(dir))throw new Error('invalid_identity_dir');
 await mkdir(dir,{mode:0o700});const g=await makeGuard(dir,undefined,{allowName:allowedName});
 const signer=generateSigner(ID);
 await g.createExclusive('attribution.pem',signer.privateKey.export({format:'pem',type:'pkcs8'}),{durableDirectory:true});
 await g.createExclusive('attribution-public.json',jsonBytes({[ID]:signer.publicKey}),{durableDirectory:true});
}
export async function initializeExternalPilotIdentity(dir,publicKey){
 if(process.platform!=='linux'||!isAbsolute(dir)||typeof publicKey!=='string')throw new Error('invalid_identity_dir');
 const key=createPublicKey({key:Buffer.from(publicKey,'base64url'),format:'der',type:'spki'});requireOk(key.asymmetricKeyType==='ed25519'&&key.export({format:'der',type:'spki'}).toString('base64url')===publicKey);
 await mkdir(dir,{mode:0o700});const g=await makeGuard(dir,undefined,{allowName:allowedName});
 await g.createExclusive('attribution-public.json',jsonBytes({[ID]:publicKey}),{durableDirectory:true});
}
async function backend(config,checkpoint=()=>{},onlinePolicyRef=null){
 if(process.platform!=='linux'||process.getuid?.()===0)throw new Error('non_root_linux_required');
 const [root,vault,identityDir]=await Promise.all([config.root,config.operatorKeyDir,config.identityDir].map(p=>{if(!isAbsolute(p))throw new Error('invalid_root');return realpath(p);}));
 requireOk(new Set([root,vault,identityDir]).size===3&&dirname(root)===dirname(vault)&&dirname(root)===dirname(identityDir));
 for(const dir of [root,vault,identityDir]){const st=await lstat(dir);requireOk(st.isDirectory()&&!st.isSymbolicLink()&&st.uid===process.getuid()&&(st.mode&0o077)===0);}
 const external=Object.hasOwn(config,'roleTransit');
 const localPaths=[join(identityDir,'attribution.pem'),join(root,'keys','agent.pem'),join(vault,'principal.pem'),join(vault,'observer.pem')];
 for(const path of localPaths){
  if(external){try{await lstat(path);throw new Error('external_local_key_forbidden');}catch(e){if(e.code!=='ENOENT')throw e;}continue;}
  const st=await lstat(path);requireOk(st.isFile()&&!st.isSymbolicLink()&&st.uid===process.getuid()&&(st.mode&0o077)===0);
 }
 const identity=await makeGuard(identityDir,undefined,{allowName:allowedName}),trust=await identity.json('attribution-public.json');
 const roleTrust=await (await makeGuard(vault,undefined,{allowName:n=>n==='trusted-keys.json'})).json('trusted-keys.json');
 requireOk(!Object.values(roleTrust).includes(trust[ID]));
 requireOk(Object.keys(trust).length===1&&typeof trust[ID]==='string');
 const providers=external?await createExternalRoleProviders(config,roleTrust,trust[ID]):null;
 const signer=external?null:{id:ID,privateKey:createPrivateKey(await identity.read('attribution.pem',4096))};
 if(signer)requireOk(signer.privateKey.asymmetricKeyType==='ed25519'&&createPublicKey(signer.privateKey).export({format:'der',type:'spki'}).toString('base64url')===trust[ID]);
 const signAttribution=p=>providers?providers.signAttribution(p):signRecord(p,signer);
 const scopeRef=sha256({root,issuer:config.issuer,audience:config.audience,tenant:config.tenant,subjects:config.subjects,clients:config.clients,scopes:config.scopes,jwks:config.jwks,...(config.providerProfile&&config.providerProfile!=='strict-v1'?{providerProfile:config.providerProfile}:{}),...(onlinePolicyRef?{onlinePolicyRef,reviewSessionBinding:'token-sha256-v1'}:{}),...(config.principalAssurance?{principalAssurance:config.principalAssurance}:{}),...(external?{externalRoles:true,roleVersions:Object.fromEntries(Object.entries(config.roleTransit).map(([role,c])=>[role,c.keyVersion])),provider:config.auditTransit.url}:{})});
 const opts={operatorKeyDir:vault,...(providers?{externalRoleProvider:providers.roleProvider}:{})},writer=await createBrokerWriter(root,join(vault,'trusted-keys.json'),{externalRoleProvider:providers?.roleProvider??null,checkpoint});
 const snapshotSigner=config.auditAnchorPath?await createSnapshotSigner(config):null;
 async function preflight(){const checks=await Promise.allSettled([...(providers?[providers.preflight()]:[]),...(snapshotSigner?[snapshotSigner.preflight()]:[])]);requireOk(checks.every(c=>c.status==='fulfilled'));}
 await preflight();
 const vaultGuard=await makeGuard(vault,undefined,{allowName:n=>n==='trusted-keys.json'}),
  rootGuard=await makeGuard(root,undefined,{allowName:n=>n==='trusted-keys.json'||n==='text-run.json'});
 const trustDigest=sha256(await vaultGuard.json('trusted-keys.json')),
  rootDigest=sha256(await rootGuard.json('text-run.json')),attributionDigest=sha256(trust);
 let invalidated=false;
 async function checkConfiguration(){
  if(invalidated)throw new Error('conflict');
  try{requireOk(sha256(await vaultGuard.json('trusted-keys.json'))===trustDigest&&sha256(await rootGuard.json('trusted-keys.json'))===trustDigest&&sha256(await rootGuard.json('text-run.json'))===rootDigest&&sha256(await identity.json('attribution-public.json'))===attributionDigest);}
  catch{invalidated=true;throw new Error('conflict');}
 }
 const actorRef=role=>sha256({issuer:config.issuer,tenant:config.tenant,sub:config.subjects[role]});
 const name=(id,stage)=>id+'-'+stage+'.json';
 function eventPayload(id,stage,boundDigest,at){
  requireOk(validId(id)&&Object.hasOwn(stages,stage)&&hex.test(boundDigest)&&typeof at==='string'&&Number.isFinite(Date.parse(at))&&new Date(Date.parse(at)).toISOString()===at);
  return {id:id+':'+stage,profile:PROFILE,proposalId:id,stage,scopeRef,subjectRef:actorRef(stages[stage]),boundDigest,at};
 }
 async function preparedEvent(id,stage,bound,actor){
  const p=eventPayload(id,stage,bound,new Date().toISOString());requireOk(actor.role===stages[stage]&&actor.subjectRef===p.subjectRef);
  return jsonBytes(await signAttribution(p));
 }
 async function event(id,stage,bound,actor){
  // Fixed stage only; no generic signing operation or caller-supplied payload.
  await identity.createExclusive(name(id,stage),await preparedEvent(id,stage,bound,actor),{durableDirectory:true});
 }
 async function bound(id,stage,digest){
  if(typeof digest!=='string')return false;
  try{
   const r=await identity.json(name(id,stage),4096);
   return r.signer===ID&&sha256(r.payload)===sha256(eventPayload(id,stage,digest,r.payload.at))&&verifyRecord(r,trust).status===STATUS.VERIFIED;
  }catch{return false;}
 }
 async function challenge(id,reviewDigest,actor){
  const nonce=randomBytes(24).toString('hex'),at=new Date().toISOString(),expiresAt=new Date(Date.parse(at)+120_000).toISOString();
  const session=onlinePolicyRef?{sessionRef:actor.sessionRef}:{};if(onlinePolicyRef)requireOk(hex.test(session.sessionRef));
  const challengeHash=sha256(nonce),boundDigest=sha256({reviewDigest,challengeHash,expiresAt,...session});
  const p={...eventPayload(id,'preview',boundDigest,at),reviewDigest,challengeHash,expiresAt,...session};
  requireOk(actor.subjectRef===p.subjectRef);
  await identity.createExclusive(name(id,'preview'),jsonBytes(await signAttribution(p)),{durableDirectory:true});
  return {challenge:nonce,challengeExpiresAt:expiresAt};
 }
 async function checkedChallenge(id,reviewDigest,nonce,at=Date.now(),sessionRef=null){
  const r=await identity.json(name(id,'preview'),4096),p=r.payload;
  const {challengeHash,expiresAt}=p,session=onlinePolicyRef?{sessionRef:p.sessionRef}:{};
  if(onlinePolicyRef)requireOk(hex.test(session.sessionRef)&&(nonce===null||sessionRef===session.sessionRef));
  const expected={...eventPayload(id,'preview',sha256({reviewDigest,challengeHash,expiresAt,...session}),p.at),reviewDigest,challengeHash,expiresAt,...session};
  requireOk(hex.test(challengeHash)&&r.signer===ID&&sha256(p)===sha256(expected)&&verifyRecord(r,trust).status===STATUS.VERIFIED&&
    Date.parse(expiresAt)-Date.parse(p.at)===120_000&&at>=Date.parse(p.at)&&at<Date.parse(expiresAt)&&
    (nonce===null||sha256(nonce)===challengeHash));
  return sha256({reviewDigest,challengeHash,...session});
 }
 async function attempt(id,stage,bind,actor){
  // Existing malformed or completed outcome/attempt must deny before mutation.
  requireOk(await identity.optional(name(id,stage),4096)===null);
  if(await identity.optional(name(id,stage+'-attempt'),4096)!==null)throw new Error('reconcile_required');
  try{await event(id,stage+'-attempt',bind,actor);}catch{throw new Error('reconcile_required');}
 }
 async function consequential(id,stage,bind,actor,authorizeAgain,fn){
  await attempt(id,stage,bind,actor);
  try{
   await authorizeAgain();
   const result=await fn();await checkpoint(stage+'-action-returned');
   await event(id,stage,result.boundDigest,actor);
   return result.response;
  }catch{throw new Error('reconcile_required');}
 }
 async function auditDetails(id){
   const r=await writer.snapshotTextReceipt(id);
   let attributed=false,grantState='NOT_CHECKED',revocationAttribution='NOT_CHECKED',binding=null;
   try{binding=await inspectPilotBinding(root,id,opts);}catch{/* no inference */}
   try{
    if(binding){
     const approvalAttempt=await identity.json(name(id,'approve-attempt'),4096);
     const approvalBind=await checkedChallenge(id,binding.reviewDigest,null,Date.parse(approvalAttempt.payload.at));
     attributed=await bound(id,'approve-attempt',approvalBind)&&await bound(id,'apply-attempt',binding.approvalDigest)&&await bound(id,'observe-attempt',binding.executionDigest)&&await bound(id,'propose',binding.actionDigest)&&await bound(id,'prepare',binding.reviewDigest)&&
       await bound(id,'approve',binding.approvalDigest)&&await bound(id,'apply',binding.executionDigest)&&await bound(id,'observe',binding.observationDigest);
    }
   }catch{/* no inference */}
   try{
    const reconciliation=await inspectBrokerReconciliation(root,id,opts);grantState=reconciliation.reservation;
    if(binding&&grantState==='REVOKED'&&await bound(id,'revoke',binding.approvalDigest)&&await bound(id,'revoke-attempt',binding.approvalDigest))revocationAttribution='VERIFIED';
   }catch{/* no assertion */}
   const after=await writer.snapshotTextReceipt(id);
   let stable=Boolean(r.actionRef)&&sha256(r)===sha256(after);
   if(['VERIFIED','INDETERMINATE'].includes(r.overall)&&(!binding||binding.receiptDigest!==r.receiptRef||grantState!=='PRESENT_VALID'||r.ledger!=='VERIFIED'))stable=false;
   const overall=stable&&Object.values(STATUS).includes(r.overall)?r.overall:'NOT_CHECKED';
   const statuses=Object.fromEntries(['integrity','signatures','authorization','outcome','completeness'].map(k=>[k,stable&&Object.values(STATUS).includes(r[k])?r[k]:'NOT_CHECKED']));
   attributed=stable&&overall==='VERIFIED'&&attributed;
   return {stable,actionRef:r.actionRef??null,receiptRef:r.receiptRef??null,display:{overall,...statuses,pilotOverall:overall==='FAILED'?'FAILED':overall==='VERIFIED'&&attributed?'VERIFIED':overall==='NOT_CHECKED'?'NOT_CHECKED':'INDETERMINATE',
     identityAttribution:attributed?'VERIFIED':'NOT_CHECKED',grantState:stable?grantState:'NOT_CHECKED',revocationAttribution:stable?revocationAttribution:'NOT_CHECKED',ledger:stable&&r.ledger==='VERIFIED'?'REPORTED_CHECKED':'NOT_CHECKED'}};
 }
 async function orphanCount(){
  let count=0;for(const id of await writer.listProposalIds())try{const b=await inspectPilotBinding(root,id,opts);if(!await bound(id,'propose',b.actionDigest))count++;}catch{count++;}
  return count;
 }
 async function handle(route,args,actor,authorizeAgain){
  await checkConfiguration();
  if(route==='readiness'){
   const orphanedProposals=await orphanCount();let ready=false;try{await preflight();ready=orphanedProposals===0;}catch{}
   return {status:ready?'READY':'NOT_READY',orphanedProposals};
  }
  if(!['audit','audit-snapshot'].includes(route)){await preflight();requireOk(await orphanCount()===0);}
  if(route==='propose'){
   let record=null;
   const r=await writer.proposeTextChange(args.filename,args.operation,args.text,async ({proposalId,actionDigest})=>{record=await preparedEvent(proposalId,'propose',actionDigest,actor);});if(r.error==='proposal_persistence_incomplete')throw new Error('reconcile_required');requireOk(r.status==='AWAITING_HUMAN_REVIEW'&&record);
   try{await checkpoint('proposal_persisted_before_attribution');await identity.createExclusive(name(r.proposalId,'propose'),record,{durableDirectory:true});}
   catch{throw new Error('reconcile_required');}
   return {proposalId:r.proposalId,status:r.status};
  }
  if(route==='audit')return (await auditDetails(args.proposalId)).display;
  if(route==='audit-snapshot'){
   requireOk(snapshotSigner);
   const rows=[];
   for(const id of args.proposalIds){
    const checked=await auditDetails(id);
    requireOk(checked.actionRef);
    const r=checked.display,stable=checked.stable;
    // Unstable or unsupported observations are not turned into verified claims.
    const statuses=Object.fromEntries(['overall','integrity','signatures','authorization','outcome','completeness','identityAttribution','revocationAttribution'].map(k=>[k,stable?r[k]:'NOT_CHECKED']));
    rows.push({proposalRef:sha256({runRef:snapshotSigner.scope.runRef,proposalId:id}),actionRef:checked.actionRef,
      receiptRef:stable?checked.receiptRef:null,...statuses,grantState:stable?r.grantState:'NOT_CHECKED',ledger:stable&&r.ledger==='REPORTED_CHECKED'?'VERIFIED':'NOT_CHECKED'});
   }
   await checkConfiguration();
   return snapshotSigner.signRows(rows);
  }
  const id=args.proposalId,b=await inspectPilotBinding(root,id,opts,route==='preview');
  requireOk(await bound(id,'propose',b.actionDigest));
  if(route==='prepare'){
   const r=await reviewTextProposal(root,id,opts);await event(id,'prepare',r.reviewDigest,actor);return {status:'prepared',reviewDigest:r.reviewDigest};
  }
  requireOk(await bound(id,'prepare',b.reviewDigest));
  if(route==='preview')return {...b.preview,reviewDigest:b.reviewDigest,...await challenge(id,b.reviewDigest,actor)};
  if(route==='approve'){
   requireOk(args.reviewDigest===b.reviewDigest);
   const bind=await checkedChallenge(id,b.reviewDigest,args.challenge,Date.now(),actor.sessionRef??null);
   return consequential(id,'approve',bind,actor,authorizeAgain,async()=>{
    const r=await approveTextProposal(root,id,args.reviewDigest,opts);return {boundDigest:r.approvalDigest,response:{status:r.status,approvalDigest:r.approvalDigest,expiresAt:r.expiresAt}};
   });
  }
  requireOk(await bound(id,'approve',b.approvalDigest));
  const approvalAttempt=await identity.json(name(id,'approve-attempt'),4096);
  requireOk(await bound(id,'approve-attempt',await checkedChallenge(id,b.reviewDigest,null,Date.parse(approvalAttempt.payload.at))));
  if(route==='revoke'){
   requireOk(args.approvalDigest===b.approvalDigest);
   return consequential(id,'revoke',b.approvalDigest,actor,authorizeAgain,async()=>{
    const r=await revokeBrokerApproval(root,id,args.approvalDigest,opts);return {boundDigest:b.approvalDigest,response:{status:r.status}};
   });
  }
  if(route==='apply'){
   return consequential(id,'apply',b.approvalDigest,actor,authorizeAgain,async()=>{
    const r=await writer.applyApprovedTextChange(id);requireOk(r.overall==='INDETERMINATE');
    const after=await inspectPilotBinding(root,id,opts);requireOk(after.executionDigest);
    return {boundDigest:after.executionDigest,response:{overall:r.overall}};
   });
  }
  if(route==='observe'){
   requireOk(await bound(id,'apply',b.executionDigest)&&await bound(id,'apply-attempt',b.approvalDigest));
   return consequential(id,'observe',b.executionDigest,actor,authorizeAgain,async()=>{
    const r=await observeTextAfter(root,id,opts),after=await inspectPilotBinding(root,id,opts);
    requireOk(after.observationDigest);return {boundDigest:after.observationDigest,response:{overall:r.overall}};
   });
  }
  throw new Error('conflict');
 }
 return handle;
}
const MAX_BODY=20_000;
async function body(req){
 const chunks=[];let n=0;
 for await(const c of req){n+=c.length;if(n>MAX_BODY)throw new Error('too_large');chunks.push(c);}
 try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));}catch{throw new Error('bad_request');}
}
async function tlsMaterial(path,max,privateKey=false){
 if(typeof path!=='string'||!isAbsolute(path))throw new Error('invalid_tls_provision');
 if(privateKey){const st=await lstat(path);requireOk(st.isFile()&&!st.isSymbolicLink()&&st.uid===process.getuid()&&(st.mode&0o077)===0);}
 const filename=path.split('/').pop(),guard=await makeGuard(dirname(path),undefined,{allowName:n=>n===filename});
 return guard.read(filename,max);
}
export async function startPilotServer(config,{port=0,transport='http-dev',tlsCertPath,tlsKeyPath,rateLimit={global:120,subject:60},checkpoint=()=>{}}={}){
 if(!['http-dev','https'].includes(transport)||transport==='http-dev'&&(tlsCertPath||tlsKeyPath)||!Number.isInteger(port)||port<0||port>65535||
    !Number.isInteger(rateLimit.global)||rateLimit.global<1||rateLimit.global>120||!Number.isInteger(rateLimit.subject)||rateLimit.subject<1||rateLimit.subject>60)throw new Error('invalid_transport_config');
 const secure=transport==='https',tls=secure?{cert:await tlsMaterial(tlsCertPath,64_000),key:await tlsMaterial(tlsKeyPath,16_000,true),minVersion:'TLSv1.3'}:{};
 config=structuredClone(config);validateAuditTransit(config);validateRoleTransit(config);if(config.roleTransit&&!secure)throw new Error('external_roles_https_required');
 if((Object.hasOwn(config,'introspection')||Object.hasOwn(config,'principalAssurance'))&&!secure)throw new Error('live_identity_https_required');
 const online=Object.hasOwn(config,'introspection')?await createOnlineIntrospector(config):null;
 if(config.principalAssurance&&!online)throw new Error('live_introspection_required_for_assurance');
 const auth=createPilotAuth(config,{includeClaims:Boolean(online)}),handle=await backend(config,checkpoint,online?.policyRef);
 async function authorize(authorization,live=false){
  const actor=await auth(authorization);
  if(live&&online)await online.verify(authorization,actor.claims);
  // No raw verified claims leave this trusted pipeline.
  return online&&actor.role==='principal'?Object.freeze({...actor,sessionRef:sha256(authorization)}):actor;
 }let active=0,actualPort,windowStart=performance.now(),anonymousCount=0,regularCount=0,reservedCount=0,draining=false;
 const subjectCounts=new Map(),sockets=new Set(),headerTimers=new Map(),metrics={requests:0,denied:0,rateLimited:0,headerDeadline:0};
 function rate(actor){
  const now=performance.now();if(now-windowStart>=60_000){windowStart=now;anonymousCount=0;regularCount=0;reservedCount=0;subjectCounts.clear();}
  if(actor===null)return ++anonymousCount<=60;
  const reserved=['audit','principal'].includes(actor.role);
  if(reserved?++reservedCount>rateLimit.global:++regularCount>rateLimit.global)return false;
  const count=(subjectCounts.get(actor.subjectRef)??0)+1;subjectCounts.set(actor.subjectRef,count);return count<=rateLimit.subject;
 }
 const opts={maxHeaderSize:12_000,requestTimeout:10_000,headersTimeout:5_000,connectionsCheckingInterval:1000,...tls};
 const api=(secure?https:http).createServer(opts,async(req,res)=>{
  clearTimeout(headerTimers.get(req.socket));headerTimers.delete(req.socket);
  const deadline=setTimeout(()=>req.socket.destroy(),10_000);deadline.unref();
  res.once('finish',()=>clearTimeout(deadline));res.once('close',()=>clearTimeout(deadline));
  const send=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Connection':'close'});res.end(JSON.stringify(value));};
  metrics.requests++;
  const err=(status)=>{metrics.denied++;if(status===429)metrics.rateLimited++;return send(status,{error:({400:'bad_request',401:'unauthorized',403:'forbidden',404:'not_found',409:'operation_denied',413:'request_too_large',415:'unsupported_media',429:'busy',503:'idp_unavailable'})[status]??'operation_denied'});};
  if(req.socket.remoteAddress!=='127.0.0.1'||req.headers.host!=='127.0.0.1:'+actualPort||req.headers.origin!==undefined||req.headers.cookie!==undefined||req.url.includes('?')||req.headersDistinct.host?.length!==1||req.headersDistinct.authorization?.length!==1&&req.headers.authorization!==undefined)return err(400);
  if(draining)return err(429);
  if(req.method==='GET'&&req.url==='/healthz'&&req.headers.authorization===undefined&&req.headers['transfer-encoding']===undefined&&(!req.headers['content-length']||req.headers['content-length']==='0'))return rate(null)?send(200,{status:'alive',transport}):err(429);
  if(req.method!=='POST')return err(400);
  const route=Object.keys(routes).find(k=>req.url==='/v1/'+k);if(!route)return err(404);
  if(req.headers['content-type']!=='application/json'||req.headersDistinct['content-type']?.length!==1)return err(415);
  if(req.headers['transfer-encoding']!==undefined||typeof req.headers['content-length']!=='string'||!/^\d{1,8}$/.test(req.headers['content-length'])||req.headersDistinct.host?.length!==1)return err(400);
  if(Number(req.headers['content-length'])>MAX_BODY)return err(413);
  let actor;try{actor=await authorize(req.headers.authorization);}catch{return err(rate(null)?401:429);}
  if(actor.role!==routes[route][0])return err(403);
  if(!rate(actor))return err(429);
  if(active>=8)return err(429);active++;
  try{
   const raw=await body(req),parse=routes[route][1].safeParse(raw);if(!parse.success)return err(400);
   try{actor=await authorize(req.headers.authorization,true);}catch(e){return err(e.message==='introspection_unavailable'?503:401);}
   if(route==='availability')return send(200,{...metrics,active,connectionLimit:16,requestLimit:8,transport});
   const result=await handle(route,parse.data,actor,async()=>{const again=await authorize(req.headers.authorization,true);requireOk(again.role===actor.role&&again.subjectRef===actor.subjectRef);});return send(200,result);
  }catch(e){if(e.message==='reconcile_required')return send(409,{error:'reconcile_required',status:'INDETERMINATE'});return err(e.message==='too_large'?413:e.message==='bad_request'?400:409);}
  finally{active--;}
 });
 api.maxConnections=16;api.maxRequestsPerSocket=1;
 // Absolute deadline from acceptance, including incomplete headers/TLS handshake.
 api.on('connection',socket=>{
  sockets.add(socket);const timer=setTimeout(()=>{metrics.headerDeadline++;socket.destroy();},3000);timer.unref();headerTimers.set(socket,timer);
  socket.once('close',()=>{sockets.delete(socket);clearTimeout(headerTimers.get(socket));headerTimers.delete(socket);});
 });
 // TLS request sockets may wrap the accepted raw socket. Clear the initial
 // timer when secure transport hands the request to HTTP via its parent socket.
 api.on('secureConnection',socket=>{
  const raw=socket._parent;
  if(raw&&headerTimers.has(raw)){clearTimeout(headerTimers.get(raw));headerTimers.delete(raw);}
  sockets.add(socket);const timer=setTimeout(()=>{metrics.headerDeadline++;socket.destroy();},3000);timer.unref();headerTimers.set(socket,timer);
  socket.once('close',()=>{sockets.delete(socket);clearTimeout(headerTimers.get(socket));headerTimers.delete(socket);});
 });
 api.on('clientError',(_e,socket)=>socket.destroy());
 await new Promise((resolve,reject)=>{api.once('error',reject);api.listen(port,'127.0.0.1',resolve);});
 actualPort=api.address().port;
 let closing;
 return {url:(secure?'https':'http')+'://127.0.0.1:'+actualPort,close:()=>{
  if(closing)return closing;draining=true;
  closing=new Promise(resolve=>{
   const timer=setTimeout(()=>{for(const socket of sockets)socket.destroy();},5000);timer.unref();
   api.close(()=>{clearTimeout(timer);resolve();});api.closeIdleConnections?.();
  });return closing;
 }};
}
