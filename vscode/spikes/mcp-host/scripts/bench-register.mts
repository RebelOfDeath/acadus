// Cost of building an McpServer with 76 tools (what a stateless server pays per request), and a tools/list round trip.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { z } from 'zod';

function build(): McpServer {
  const server = new McpServer({ name: 'bench', version: '1' });
  for (let i = 0; i < 76; i++) {
    server.registerTool(`acadus_tool_${i}`, {
      description: 'A tool with a description of typical length, explaining what it does and when an agent should call it.',
      inputSchema: { id: z.string().describe('Artifact id'), force: z.boolean().default(false), limit: z.number().int().min(1).max(200).default(20), kinds: z.array(z.enum(['figure', 'value'])).optional(), path: z.string().optional() }
    }, async () => ({ content: [{ type: 'text', text: 'ok' }] }));
  }
  return server;
}

for (let warm = 0; warm < 3; warm++) build();
let t = performance.now();
const n = 200;
for (let i = 0; i < n; i++) build();
console.log(`build McpServer with 76 tools: ${((performance.now() - t) / n).toFixed(2)} ms each`);

const [a, b] = InMemoryTransport.createLinkedPair();
const server = build();
await server.connect(a);
const client = new Client({ name: 'c', version: '1' });
await client.connect(b);
t = performance.now();
for (let i = 0; i < 100; i++) await client.listTools();
console.log(`tools/list: ${((performance.now() - t) / 100).toFixed(2)} ms each`);
const list = await client.listTools();
console.log(`tools/list payload: ${JSON.stringify(list).length} bytes`);
t = performance.now();
for (let i = 0; i < 1000; i++) await client.callTool({ name: 'acadus_tool_5', arguments: { id: 'x' } });
console.log(`tools/call: ${((performance.now() - t) / 1000).toFixed(3)} ms each`);
console.log(`heap: ${(process.memoryUsage().heapUsed / 1e6).toFixed(0)} MB`);
