import test from 'node:test';
import assert from 'node:assert/strict';
import {createPilotAuth} from '../packages/integrations/pilot/src/auth.mjs';
import {identityFixture} from './helpers/pilot-issuer.mjs';
test('pinned local access token verifies exact identity and role, no subject or token in result',async()=>{
 const f=await identityFixture(),auth=createPilotAuth(f.options);
 const token=await f.token('agent');
 const a=await auth('Bearer '+token);assert.equal(a.role,'agent');assert.match(a.subjectRef,/^[a-f0-9]{64}$/);
 assert.equal(JSON.stringify(a).includes('agent-001'),false);assert.equal(JSON.stringify(a).includes(token),false);
});
test('wrong issuer/audience/tenant/sub, expired/future/missing claims, token confusion, forged signature denied',async()=>{
 const f=await identityFixture(),auth=createPilotAuth(f.options),now=Math.floor(Date.now()/1000);
 const variants=[{iss:'https://other.invalid'},{aud:'other'},{aud:['agent-receipt-local','other']},{tenant:'other'},{sub:'unknown'},{client_id:'other'},{client_id:undefined},{azp:'other'},{scope:'pilot:audit'},{scope:undefined},{exp:now-1},{nbf:now+60},{iat:now+60},{exp:now+1000},{nbf:undefined}];
 for(const v of variants)await assert.rejects(auth('Bearer '+await f.token('agent',v)));
 for(const h of [{typ:'JWT'},{kid:'other'},{jku:'https://external.invalid'}])await assert.rejects(auth('Bearer '+await f.token('agent',{},h)));
 const other=await identityFixture();await assert.rejects(auth('Bearer '+await other.token('agent')));
 await assert.rejects(auth('Basic abc'));await assert.rejects(auth('Bearer bad'));await assert.rejects(auth('Bearer '+('x'.repeat(9000))));
});
test('duplicate role identity and private JWK configuration denied',async()=>{
 const f=await identityFixture();
 assert.throws(()=>createPilotAuth({...f.options,subjects:{...f.options.subjects,audit:f.options.subjects.agent}}));
 assert.throws(()=>createPilotAuth({...f.options,jwks:{keys:[{...f.options.jwks.keys[0],d:'private'}]}}));
});

test('expired token cannot revive after backward wall-clock jump; latched denial',async()=>{
 const f=await identityFixture(),original=Date.now,base=original();
 try{
  Date.now=()=>base;
  const auth=createPilotAuth(f.options),now=Math.floor(base/1000);
  const token=await f.token('agent',{iat:now-120,nbf:now-120,exp:now+1});
  assert.equal((await auth('Bearer '+token)).role,'agent');
  Date.now=()=>base+2000;await assert.rejects(auth('Bearer '+token));
  Date.now=()=>base;await assert.rejects(auth('Bearer '+token));
  Date.now=()=>base+5000;await assert.rejects(auth('Bearer '+await f.token('agent')));
 }finally{Date.now=original;}
});
test('explicit Keycloak at+jwt profile permits omitted optional nbf (effective iat), default still denies; validates nbf when present',async()=>{
 const f=await identityFixture(),strict=createPilotAuth(f.options),provider=createPilotAuth({...f.options,providerProfile:'keycloak-at+jwt-v1'}),now=Math.floor(Date.now()/1000);
 const actualShape=await f.token('agent',{nbf:undefined,typ:'Bearer',jti:'synthetic-jti'});
 await assert.rejects(strict('Bearer '+actualShape));
 assert.equal((await provider('Bearer '+actualShape)).role,'agent');
 await assert.rejects(provider('Bearer '+await f.token('agent',{nbf:now+60,typ:'Bearer',jti:'synthetic-jti'})));
 await assert.rejects(provider('Bearer '+await f.token('agent',{nbf:undefined,typ:'ID',jti:'synthetic-jti'})));
 await assert.rejects(provider('Bearer '+await f.token('agent',{nbf:undefined,typ:'Bearer',jti:'synthetic-jti'},{typ:'JWT'})));
});
test('explicit exact OAuth scope list supports OpenID + single pilot scope without accepting extras or reordered scope',async()=>{
 const f=await identityFixture(),auth=createPilotAuth({...f.options,scopes:{...f.options.scopes,principal:'openid pilot:approve'}});
 assert.equal((await auth('Bearer '+await f.token('principal',{scope:'openid pilot:approve'}))).role,'principal');
 await assert.rejects(auth('Bearer '+await f.token('principal',{scope:'openid pilot:approve profile'})));
 await assert.rejects(auth('Bearer '+await f.token('principal',{scope:'pilot:approve openid'})));
 assert.throws(()=>createPilotAuth({...f.options,scopes:{...f.options.scopes,principal:'openid openid'}}));
});
test('optional principal assurance requires exact ACR and fresh signed auth_time; other roles unaffected',async()=>{
 const f=await identityFixture(),policy={requiredAcr:'2',maxAuthAgeSeconds:30};
 const config={...f.options,providerProfile:'keycloak-at+jwt-v1',principalAssurance:policy};
 const auth=createPilotAuth(config),now=Math.floor(Date.now()/1000);
 const extra={typ:'Bearer',jti:'proof-token',nbf:undefined,acr:'2',iat:now,exp:now+120,auth_time:now};
 assert.equal((await auth('Bearer '+await f.token('principal',extra))).role,'principal');
 for(const claims of [{acr:'1'},{acr:undefined},{auth_time:undefined},{auth_time:now-31},{auth_time:now+1},{auth_time:'now'}]){
  await assert.rejects(auth('Bearer '+await f.token('principal',{...extra,...claims})));
 }
 assert.equal((await auth('Bearer '+await f.token('agent',{typ:'Bearer',jti:'agent-proof',nbf:undefined}))).role,'agent');
 assert.throws(()=>createPilotAuth({...config,principalAssurance:{...policy,maxAuthAgeSeconds:3600}}));
});
