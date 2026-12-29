import https from 'node:https';
import {randomUUID} from 'node:crypto';
import {lstat,realpath} from 'node:fs/promises';
import {dirname,basename,isAbsolute} from 'node:path';
import {canonicalBytes,sha256,verifyRecord,STATUS} from '../../../core/src/index.mjs';
import {makeGuard} from '../../coding/src/files.mjs';
import {SNAPSHOT_SIGNER,parseSnapshot} from '../../audit/src/snapshot-schema.mjs';

export const TRANSIT_ROLE_KEYS=Object.freeze({audit:'agent-receipt-audit-snapshot',agent:'agent-receipt-agent',principal:'agent-receipt-principal',observer:'agent-receipt-observer',attribution:'agent-receipt-attribution'});
const MAX_RESPONSE=8192,DEADLINE=5000;
const fail=()=>{throw new Error('external_audit_signing_unavailable');};
export function validateAuditTransit(config){
 const c=config.auditTransit;
 if(!Object.hasOwn(config,'auditTransit'))return;
 if(!config.auditAnchorPath||!c||typeof c!=='object'||Array.isArray(c)||Object.keys(c).sort().join(',')!=='caPath,keyVersion,mode,tokenPath,url'||
    c.mode!=='openbao-transit-v1'||typeof c.url!=='string'||!/^https:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(c.url)||
    Number(c.url.split(':').at(-1))>65535||!Number.isSafeInteger(c.keyVersion)||c.keyVersion<1||c.keyVersion>2147483647||
    ![c.caPath,c.tokenPath].every(p=>typeof p==='string'&&isAbsolute(p)))fail();
}
async function readFileGuarded(path,max){
 const guard=await makeGuard(dirname(path),undefined,{allowName:n=>n===basename(path)});
 return guard.read(basename(path),max);
}
export async function readTransitCredential(config,c){
 validateAuditTransit({...config,auditTransit:c});
 const dir=await realpath(dirname(c.tokenPath));
 const protectedDirs=await Promise.all([config.root,config.operatorKeyDir,config.identityDir,dirname(config.auditAnchorPath)].map(path=>realpath(path)));
 // Credentials stay in a distinct private directory, not in the agent run or evidence.
 const ds=await lstat(dirname(c.tokenPath)),st=await lstat(c.tokenPath);
 if(protectedDirs.includes(dir)||dirname(dir)!==dirname(protectedDirs[0])||!ds.isDirectory()||ds.isSymbolicLink()||ds.uid!==process.getuid()||(ds.mode&0o077)!==0||
    !st.isFile()||st.isSymbolicLink()||st.uid!==process.getuid()||(st.mode&0o077)!==0)fail();
 const tokenBytes=await readFileGuarded(c.tokenPath,1024),token=tokenBytes.toString('utf8').replace(/\n$/,'');
 if(!/^[A-Za-z0-9._-]{8,512}$/.test(token)||!Buffer.from(token+'\n').equals(tokenBytes)&&!Buffer.from(token).equals(tokenBytes))fail();
 return token;
}
export async function createFixedTransitSigner(config,c,role,signer,publicKey){
 if(!Object.hasOwn(TRANSIT_ROLE_KEYS,role)||!c)fail();
 const token=await readTransitCredential(config,c);
 const ca=await readFileGuarded(c.caPath,64_000),endpoint=new URL('/v1/transit/sign/'+TRANSIT_ROLE_KEYS[role],c.url).href;
 async function request(bytes){
  const body=Buffer.from(JSON.stringify({input:bytes.toString('base64'),key_version:c.keyVersion,prehashed:false}));
  return new Promise((resolve,reject)=>{
   let deadline;
   const denied=()=>reject(new Error('external_audit_signing_unavailable'));
   const req=https.request(endpoint,{method:'POST',ca,rejectUnauthorized:true,minVersion:'TLSv1.3',agent:false,
    headers:{'Content-Type':'application/json','Content-Length':body.length,'X-Vault-Token':token}},res=>{
     if(res.statusCode!==200){res.destroy();denied();return;}
     const chunks=[];let n=0;
     res.on('data',chunk=>{n+=chunk.length;if(n>MAX_RESPONSE){res.destroy();denied();}else chunks.push(chunk);});
     res.on('error',denied);res.on('aborted',denied);
     res.on('end',()=>{try{const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));resolve(value?.data?.signature);}catch{denied();}});
    });
   req.on('error',denied);req.once('close',()=>clearTimeout(deadline));deadline=setTimeout(()=>{req.destroy();denied();},DEADLINE);
   req.end(body);
  });
 }
 async function sign(payload){
   try{
    const bytes=canonicalBytes(payload);if(bytes.length>65_536)fail();
    const response=await request(bytes);
    const prefix=`vault:v${c.keyVersion}:`;
    if(typeof response!=='string'||!response.startsWith(prefix))fail();
    const value=response.slice(prefix.length),raw=Buffer.from(value,'base64');
    if(raw.length!==64||raw.toString('base64')!==value)fail();
    const e={payload,signer,alg:'Ed25519',signature:raw.toString('base64url'),digest:sha256(bytes)};
    if(verifyRecord(e,{[signer]:publicKey}).status!==STATUS.VERIFIED)fail();
    return e;
   }catch{fail();}
 }
 return Object.freeze({sign,async preflight(){await sign({profile:'agent-receipt.transit-readiness.v1',version:'1',id:'readiness:'+randomUUID(),role,challenge:randomUUID()});return true;}});
}
export async function createTransitAuditSigner(config,publicKey,scope){
 validateAuditTransit(config);
 const signer=await createFixedTransitSigner(config,config.auditTransit,'audit',SNAPSHOT_SIGNER,publicKey);
 return Object.freeze({preflight:()=>signer.preflight(),async signSnapshot(payload){
   try{
    const bytes=canonicalBytes(payload);
    if(sha256(payload.scope)!==sha256(scope))fail();
    parseSnapshot(JSON.stringify({payload,signer:SNAPSHOT_SIGNER,alg:'Ed25519',signature:Buffer.alloc(64).toString('base64url'),digest:sha256(bytes)}));
    return await signer.sign(payload);
   }catch{fail();}
 }});
}
