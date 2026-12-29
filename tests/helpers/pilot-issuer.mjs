import {generateKeyPair,exportJWK,SignJWT} from 'jose';
export async function identityFixture(){
 const {publicKey,privateKey}=await generateKeyPair('ES256'),jwk={...await exportJWK(publicKey),kid:'synthetic-k1',alg:'ES256',use:'sig'};
 const issuer='https://synthetic.invalid',audience='agent-receipt-local',tenant='test-tenant',subjects={principal:'principal-001',observer:'observer-001',agent:'agent-001',audit:'audit-001'};
 const clients={principal:'principal-client',observer:'observer-client',agent:'agent-client',audit:'audit-client'},scopes={principal:'pilot:approve',observer:'pilot:observe',agent:'pilot:action',audit:'pilot:audit'};
 const options={issuer,audience,tenant,subjects,clients,scopes,jwks:{keys:[jwk]}};
 async function token(role,overrides={},header={}){
  const now=Math.floor(Date.now()/1000);
  return new SignJWT({iss:issuer,aud:audience,sub:subjects[role],tenant,client_id:clients[role],scope:scopes[role],iat:now,nbf:now,exp:now+120,...overrides}).setProtectedHeader({alg:'ES256',typ:'at+jwt',kid:'synthetic-k1',...header}).sign(privateKey);
 }
 return {options,token,privateKey};
}
