import https from 'node:https';
import {isAbsolute,dirname,basename} from 'node:path';
import {lstat} from 'node:fs/promises';
import {TextDecoder} from 'node:util';
import {sha256} from '../../../core/src/index.mjs';
import {makeGuard} from '../../coding/src/files.mjs';
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).sort().join(',')===[...keys].sort().join(',');
const maxResponse=16_384,timeout=3000;
const reject=()=>{throw new Error('introspection_denied');};
const unavailable=()=>{throw new Error('introspection_unavailable');};
async function provision(path,max,secret=false){
 if(typeof path!=='string'||!isAbsolute(path))unavailable();
 const st=await lstat(path);
 if(!st.isFile()||st.isSymbolicLink()||secret&&(st.uid!==process.getuid()||(st.mode&0o077)!==0))unavailable();
 const guard=await makeGuard(dirname(path),undefined,{allowName:n=>n===basename(path)});
 return {async read(){
  const current=await lstat(path);
  if(!current.isFile()||current.isSymbolicLink()||secret&&(current.uid!==process.getuid()||(current.mode&0o077)!==0))unavailable();
  return guard.read(basename(path),max);
 }};
}
export async function createOnlineIntrospector(config){
 try{
  if(process.platform!=='linux'||process.getuid?.()===0||config.providerProfile!=='keycloak-at+jwt-v1'||!exact(config.introspection,['endpoint','caPath','credentialsPath']))unavailable();
  const i=config.introspection,issuer=new URL(config.issuer),endpoint=new URL(i.endpoint);
  if(issuer.protocol!=='https:'||issuer.hostname!=='127.0.0.1'||!issuer.port||issuer.username||issuer.password||issuer.search||issuer.hash||
     endpoint.href!==config.issuer+'/protocol/openid-connect/token/introspect'||endpoint.origin!==issuer.origin||!/^\/realms\/[A-Za-z0-9._-]+$/.test(issuer.pathname))unavailable();
  const caFile=await provision(i.caPath,64_000),secretFile=await provision(i.credentialsPath,4096,true);
  const ca=await caFile.read(),secretBytes=await secretFile.read(),credential=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(secretBytes));
  if(!exact(credential,['clientId','clientSecret'])||typeof credential.clientId!=='string'||!/^[A-Za-z0-9._-]{1,200}$/.test(credential.clientId)||typeof credential.clientSecret!=='string'||credential.clientSecret.length<16||credential.clientSecret.length>512||/[\x00-\x1f\x7f]/.test(credential.clientSecret))unavailable();
  const caRef=sha256(ca),credentialRef=sha256(secretBytes),policyRef=sha256({endpoint:i.endpoint,caRef,clientId:credential.clientId});
  let invalidated=false;
  async function checkProvision(){
   if(invalidated)unavailable();
   try{if(sha256(await caFile.read())!==caRef||sha256(await secretFile.read())!==credentialRef)throw new Error();}
   catch{invalidated=true;unavailable();}
  }
  async function request(token){
   // Client secret in POST body over pinned TLS; never logged; no redirect,
   // no caller-specified URL, no dynamically selected trust or retry.
   const data=Buffer.from(new URLSearchParams({client_id:credential.clientId,client_secret:credential.clientSecret,token,token_type_hint:'access_token'}).toString());
   return new Promise((resolve,rejectPromise)=>{
    let complete=false;
    const finish=(error,value)=>{if(complete)return;complete=true;clearTimeout(timer);error?rejectPromise(new Error('introspection_unavailable')):resolve(value);};
    const req=https.request(endpoint,{ca,method:'POST',rejectUnauthorized:true,minVersion:'TLSv1.3',agent:false,headers:{'Content-Type':'application/x-www-form-urlencoded','Content-Length':data.length,Accept:'application/json','Cache-Control':'no-store'}},res=>{
     if(res.statusCode!==200||!/^application\/json(?:\s*;|$)/i.test(res.headers['content-type']??'')){res.destroy();finish(true);return;}
     const chunks=[];let size=0;
     res.on('data',chunk=>{size+=chunk.length;if(size>maxResponse){res.destroy();finish(true);}else chunks.push(chunk);});
     res.on('error',()=>finish(true));res.on('aborted',()=>finish(true));
     res.on('end',()=>{try{finish(false,JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))));}catch{finish(true);}});
    });
    const timer=setTimeout(()=>{req.destroy();finish(true);},timeout);timer.unref();
    req.on('error',()=>finish(true));req.end(data);
   });
  }
  return Object.freeze({policyRef,async verify(authorization,claims){
   await checkProvision();
   if(typeof authorization!=='string'||authorization.length>8192||!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(authorization)||!claims||claims.iss!==config.issuer)reject();
   const r=await request(authorization.slice(7));
   if(!r||typeof r!=='object'||Array.isArray(r)||typeof r.active!=='boolean')unavailable();
   if(r.active!==true)reject();
   // Actual pinned Keycloak response provides all these fields. A true
   // status with absent or mismatched binding cannot authorize this token.
   for(const k of ['iss','aud','sub','client_id','azp','scope','tenant','exp','iat','jti','typ'])if(r[k]!==claims[k]||r[k]===undefined)reject();
   if(r.typ!=='Bearer'||r.nbf!==claims.nbf||r.exp<=Math.floor(Date.now()/1000))reject();
   if(config.principalAssurance&&claims.client_id===config.clients?.principal){
    const now=Math.floor(Date.now()/1000),policy=config.principalAssurance;
    if(r.acr!==claims.acr||r.auth_time!==claims.auth_time||r.acr!==policy.requiredAcr||!Number.isSafeInteger(r.auth_time)||r.auth_time>r.iat||r.auth_time>now||now-r.auth_time>policy.maxAuthAgeSeconds)reject();
   }
   return true;
  }});
 }catch{unavailable();}
}
