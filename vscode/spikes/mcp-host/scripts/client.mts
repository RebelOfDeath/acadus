// External MCP client check: node scripts/client.mts <info.json> [--confirm]
import { readFileSync } from 'node:fs';
import * as http from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const info = JSON.parse(readFileSync(process.argv[2]!, 'utf8')) as { url: string; token: string; port: number };
const withConfirm = process.argv.includes('--confirm');

async function raw(label: string, init: RequestInit & { headers?: Record<string, string> }) {
  const response = await fetch(info.url, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }), ...init, headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...init.headers } });
  console.log(`${label}: HTTP ${response.status}`);
  await response.text();
}

await raw('no token', {});
await raw('wrong token', { headers: { authorization: 'Bearer nope' } });
await raw('browser origin', { headers: { authorization: `Bearer ${info.token}`, origin: 'http://evil.example' } });
await raw('rebound host', { headers: { authorization: `Bearer ${info.token}`, host: 'evil.example' } });
await new Promise<void>((resolve) => {
  const request = http.request({ host: '127.0.0.1', port: info.port, path: '/mcp', method: 'POST', headers: { host: 'evil.example', authorization: `Bearer ${info.token}`, 'content-type': 'application/json' } }, (response) => {
    console.log(`rebound host (raw http): HTTP ${response.statusCode}`);
    response.resume();
    response.on('end', resolve);
  });
  request.end('{}');
});
await raw('no session', { headers: { authorization: `Bearer ${info.token}` } });

const client = new Client({ name: 'external-check', version: '0.0.1' });
const transport = new StreamableHTTPClientTransport(new URL(info.url), { requestInit: { headers: { Authorization: `Bearer ${info.token}` } } });
await client.connect(transport);
console.log('connected, session', transport.sessionId, 'server', client.getServerVersion());
const tools = await client.listTools();
console.log('tools:', tools.tools.map((t) => t.name).join(', '));
console.log('schema of active_editor:', JSON.stringify(tools.tools[0]!.inputSchema));
const editor = await client.callTool({ name: 'acadus_spike_active_editor', arguments: { maxLines: 5 } });
console.log('active_editor:', JSON.stringify(editor.structuredContent));
const bad = await client.callTool({ name: 'acadus_spike_active_editor', arguments: { maxLines: 0 } }).catch((e) => ({ thrown: String(e) }));
console.log('invalid args:', JSON.stringify(bad).slice(0, 200));
const progress: string[] = [];
const slow = await client.callTool({ name: 'acadus_spike_slow', arguments: { seconds: 3 } }, undefined, { onprogress: (p) => progress.push(`${p.progress}/${p.total}`), resetTimeoutOnProgress: true });
console.log('slow call:', JSON.stringify(slow.content), 'progress:', progress.join(' '));
const controller = new AbortController();
setTimeout(() => controller.abort(), 1500);
const aborted = await client.callTool({ name: 'acadus_spike_slow', arguments: { seconds: 30 } }, undefined, { signal: controller.signal }).catch((e) => `aborted client-side: ${String(e).slice(0, 80)}`);
console.log('abort:', typeof aborted === 'string' ? aborted : JSON.stringify(aborted));
if (withConfirm) {
  const started = Date.now();
  const result = await client.callTool({ name: 'acadus_spike_confirm_action', arguments: { action: 'run producer train.py', details: 'Runs project code on this machine.' } }, undefined, { timeout: 120_000 });
  console.log(`confirm after ${Date.now() - started} ms:`, JSON.stringify(result));
}
await transport.terminateSession();
await client.close();
console.log('closed cleanly');
