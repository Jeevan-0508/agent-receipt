import {performance} from 'node:perf_hooks';
import {createLocalJWKSet,jwtVerify} from 'jose';
import {sha256} from '../../../core/src/index.mjs';
const roleNames=['agent','audit','observer','principal'];
const label=s=>typeof s==='string'&&s.length>=1&&s.length<=200&&!/[\x00-\x20\x7f]/.test(s);
const scopeLabel=s=>typeof s==='string'&&s.length<=200&&s.split(' ').length<=4&&s.split(' ').every(label)&&new Set(s.split(' ')).size===s.split(' ').length;
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).sort().join(',')===[...keys].sort().join(',');
const b64=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{43}$/.test(s)&&Buffer.from(s,'base64url').toString('base64url')===s;
export function createPilotAuth({issuer,audience,tenant,subjects,clients,scopes,jwks,providerProfile='strict-v1',principalAssurance}={}, {includeClaims=false}={}){
 if(!['strict-v1','keycloak-at+jwt-v1'].includes(providerProfile)||!label(issuer)||!issuer.startsWith('https://')||!label(audience)||!label(tenant)||!exact(subjects,roleNames)||!Object.values(subjects).every(label)||new Set(Object.values(subjects)).size!==4||!exact(clients,roleNames)||!exact(scopes,roleNames)||!Object.values(clients).every(label)||!Object.values(scopes).every(scopeLabel)||new Set(Object.values(clients)).size!==4||new Set(Object.values(scopes)).size!==4||
   !exact(jwks,['keys'])||!Array.isArray(jwks.keys)||jwks.keys.length<1||jwks.keys.length>4||
   !jwks.keys.every(k=>exact(k,['kty','crv','x','y','kid','alg','use'])&&k.kty==='EC'&&k.crv==='P-256'&&k.alg==='ES256'&&k.use==='sig'&&b64(k.x)&&b64(k.y)&&label(k.kid))||
   new Set(jwks.keys.map(k=>k.kid)).size!==jwks.keys.length)throw new Error('invalid_pilot_identity_config');
 if(principalAssurance!==undefined&&(providerProfile!=='keycloak-at+jwt-v1'||!exact(principalAssurance,['requiredAcr','maxAuthAgeSeconds'])||!label(principalAssurance.requiredAcr)||!Number.isInteger(principalAssurance.maxAuthAgeSeconds)||principalAssurance.maxAuthAgeSeconds<1||principalAssurance.maxAuthAgeSeconds>300))throw new Error('invalid_principal_assurance_config');
 const keys=createLocalJWKSet(structuredClone(jwks)),roles=new Map(Object.entries(subjects).map(([role,sub])=>[sub,role])),kids=new Set(jwks.keys.map(k=>k.kid));
 const keycloak=providerProfile==='keycloak-at+jwt-v1';
 const bootWall=Date.now(),bootMono=performance.now();let lastWall=bootWall,clockInvalid=false;
 return async authorization=>{
  try{
   const wall=Date.now();
   if(clockInvalid||wall<lastWall||wall+1000<bootWall+(performance.now()-bootMono)){clockInvalid=true;throw new Error();}
   lastWall=wall;
   if(typeof authorization!=='string'||authorization.length>8192||!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(authorization))throw new Error();
   const {payload:p,protectedHeader:h}=await jwtVerify(authorization.slice(7),keys,{algorithms:['ES256'],issuer,audience,typ:'at+jwt',requiredClaims:keycloak?['sub','exp','iat','jti','client_id']:['sub','exp','nbf','iat'],maxTokenAge:300,currentDate:new Date(wall)});
   const now=Math.floor(wall/1000),nbf=keycloak&&p.nbf===undefined?p.iat:p.nbf;
   if(!exact(h,['alg','kid','typ'])||h.alg!=='ES256'||h.typ!=='at+jwt'||!kids.has(h.kid)||p.aud!==audience||p.tenant!==tenant||!roles.has(p.sub)||keycloak&&(!label(p.jti)||p.typ!=='Bearer')||p.client_id!==clients[roles.get(p.sub)]||p.azp!==undefined&&p.azp!==p.client_id||p.scope!==scopes[roles.get(p.sub)]||
      ![p.iat,nbf,p.exp].every(Number.isSafeInteger)||p.iat>now||nbf>now||p.exp<=now||p.exp-p.iat>300||p.exp<=nbf||nbf<p.iat)throw new Error();
   if(principalAssurance&&roles.get(p.sub)==='principal'&&(p.acr!==principalAssurance.requiredAcr||!Number.isSafeInteger(p.auth_time)||p.auth_time>p.iat||p.auth_time>now||p.auth_time<0||now-p.auth_time>principalAssurance.maxAuthAgeSeconds))throw new Error();
   const identity={role:roles.get(p.sub),subjectRef:sha256({issuer,tenant,sub:p.sub})};
   if(includeClaims)identity.claims=Object.freeze(Object.fromEntries(['iss','aud','sub','client_id','azp','scope','tenant','exp','iat','jti','typ','nbf','acr','auth_time'].map(k=>[k,p[k]])));
   return Object.freeze(identity);
  }catch{throw new Error('unauthorized');}
 };
}
