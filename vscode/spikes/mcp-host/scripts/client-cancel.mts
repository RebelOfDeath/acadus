// Starts the confirm tool and gives up after 2 s: what happens to the dialog and to the late answer?
import { readFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
const info = JSON.parse(readFileSync(process.argv[2]!, 'utf8')) as { url: string; token: string };
const client = new Client({ name: 'cancel-check', version: '0.0.1' });
const transport = new StreamableHTTPClientTransport(new URL(info.url), { requestInit: { headers: { Authorization: `Bearer ${info.token}` } } });
await client.connect(transport);
try {
  await client.callTool({ name: 'acadus_spike_confirm_action', arguments: { action: 'late answer' } }, undefined, { timeout: 2000 });
} catch (error) {
  console.log('client gave up:', String(error));
}
await transport.terminateSession();
await client.close();
