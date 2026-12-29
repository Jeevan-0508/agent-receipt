import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { createLocalVerifier } from './local-verifier.mjs';

function parseArgs(args) {
  const values = new Map();
  if (args.length !== 4) throw new Error('invalid_verifier_configuration');
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i];
    const value = args[i + 1];
    if (!['--evidence-dir', '--trusted-keys'].includes(flag) || values.has(flag) || !value || value.startsWith('--')) throw new Error('invalid_verifier_configuration');
    values.set(flag, value);
  }
  return { evidenceDir: values.get('--evidence-dir'), trustedKeysPath: values.get('--trusted-keys') };
}

async function main() {
  const verifier = await createLocalVerifier(parseArgs(process.argv.slice(2)));
  const server = new McpServer({ name: 'agent-receipt-local-verifier', version: '0.1.0' });
  server.registerTool('verify_receipt', {
    description: 'Verify an existing signed Agent Receipt single-booking demo, synthetic coding or opt-in text-workspace package in the configured local evidence directory. Returns only minimized verification dispositions and diagnostic codes, not package content.',
    inputSchema: z.strictObject({ filename: z.string().min(1).max(128) }),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  }, async ({ filename }) => {
    const result = await verifier.verifyFile(filename);
    return { content: [{ type: 'text', text: JSON.stringify(result) }], isError: result.overall === 'NOT_CHECKED' };
  });
  await server.connect(new StdioServerTransport());
}

try {
  await main();
} catch {
  // Protocol transport owns stdout. Do not disclose configuration paths or file contents.
  console.error('Agent Receipt verifier could not start: check local verifier configuration.');
  process.exitCode = 2;
}
