// Test-only controlled interruption at the durable-before-write boundary.
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {makeGuard} from '../../packages/integrations/coding/src/files.mjs';
import {reserveBrokerApproval,validLedgerName} from '../../packages/integrations/text/src/broker-ledger.mjs';
const [root,id]=process.argv.slice(2);
const approval=JSON.parse(await readFile(join(root,'proposals',id,'approval.json'),'utf8'));
const guard=await makeGuard(root,undefined,{allowName:n=>n==='mutation-lock.json'});
const ledger=await makeGuard(join(root,'ledger'),guard,{allowName:validLedgerName});
await reserveBrokerApproval(ledger,approval.payload.action,approval);
await guard.createExclusive('mutation-lock.json',Buffer.from(randomUUID()),{durableDirectory:true});
// Exit as if interrupted before touching the target or releasing lock.
