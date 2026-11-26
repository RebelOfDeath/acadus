// Host tests that need no VS Code: session reaping, 404 after expiry, shutdown with a call in flight, port reuse.
import * as net from 'node:net';
import { z } from 'zod';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { startMcpHost } from '../src/mcpHost.ts';

const registerTools = (server: import('@modelcontextprotocol/sdk/server/mcp.js').McpServer) => {
  server.registerTool('wait', { inputSchema: { ms: z.number() } }, async ({ ms }) => { await new Promise((r) => setTimeout(r, ms)); return { content: [{ type: 'text', text: 'done' }] }; });
};
const connect = async (url: string, token: string) => {
  const client = new Client({ name: 't', version: '1' });
  const transport = new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: `Bearer ${token}` } } });
  await client.connect(transport);
  return { client, transport };
};
const portOpen = (port: number) => new Promise<boolean>((resolve) => { const s = net.connect(port, '127.0.0.1'); s.once('connect', () => { s.destroy(); resolve(true); }); s.once('error', () => resolve(false)); });

// 1. stateful: a client that never sends DELETE is reaped; a call on the dead session gets a 404 the SDK client does not hide
const stateful = await startMcpHost({ mode: 'stateful', sessionIdleMs: 1000, registerTools });
const a = await connect(stateful.url, stateful.token);
console.log('stateful: sessions after connect =', stateful.sessionCount());
await new Promise((r) => setTimeout(r, 2500));
console.log('stateful: sessions after 2.5 s idle =', stateful.sessionCount());
console.log('stateful: call on reaped session ->', await a.client.callTool({ name: 'wait', arguments: { ms: 1 } }).then(() => 'ok', (e) => String(e).slice(0, 110)));

// 2. a long call keeps its session alive past the idle limit
const b = await connect(stateful.url, stateful.token);
const long = b.client.callTool({ name: 'wait', arguments: { ms: 2500 } }, undefined, { timeout: 10_000 });
await new Promise((r) => setTimeout(r, 1800));
console.log('stateful: sessions while a 2.5 s call is running (idle limit 1 s) =', stateful.sessionCount());
console.log('stateful: long call ->', JSON.stringify((await long).content));

// 3. shutdown with a call in flight closes the port and fails the call
const c = await connect(stateful.url, stateful.token);
const inflight = c.client.callTool({ name: 'wait', arguments: { ms: 5000 } }, undefined, { timeout: 10_000 }).then(() => 'completed', (e) => `failed: ${String(e).slice(0, 80)}`);
await new Promise((r) => setTimeout(r, 300));
const started = Date.now();
await stateful.dispose();
console.log(`dispose took ${Date.now() - started} ms; port open after = ${await portOpen(stateful.port)}; in-flight call ${await inflight}`);

// 4. stateless: a restart on the same port and token keeps a client working (no session to lose)
const first = await startMcpHost({ mode: 'stateless', registerTools });
const client = await connect(first.url, first.token);
await first.dispose();
const second = await startMcpHost({ mode: 'stateless', registerTools, preferredPort: first.port, token: first.token });
console.log('stateless: restarted on same port =', second.port === first.port);
console.log('stateless: call from the client of the old host ->', await client.client.callTool({ name: 'wait', arguments: { ms: 1 } }).then((r) => JSON.stringify(r.content), (e) => String(e).slice(0, 100)));
await second.dispose();

// 5. preferred port taken
const blocker = net.createServer().listen(0, '127.0.0.1');
await new Promise((r) => blocker.once('listening', r));
const taken = (blocker.address() as net.AddressInfo).port;
const fallback = await startMcpHost({ registerTools, preferredPort: taken });
console.log(`preferred port ${taken} taken -> got ${fallback.port}, fellBack=${fallback.portFellBack}`);
await fallback.dispose();
blocker.close();
