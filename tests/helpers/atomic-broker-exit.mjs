import {createBrokerWriter} from '../../packages/integrations/text/src/workflow.mjs';
const [root,anchor,id,stop]=process.argv.slice(2);
const writer=await createBrokerWriter(root,anchor,{checkpoint:stage=>{if(stage===stop)process.exit(79);}});
await writer.applyApprovedTextChange(id);
process.exit(80); // checkpoint not reached
