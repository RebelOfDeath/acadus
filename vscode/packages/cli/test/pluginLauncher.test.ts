import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

/** The launcher the Claude Code plugin starts its MCP server with (`claude/acadus/bin/acadus-mcp.mjs`). */
const LAUNCHER = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../../claude/acadus/bin/acadus-mcp.mjs',
);

/** A stand-in for `acadus mcp`: answers initialize and tools/list, and lists the arguments it was given. */
const FAKE_CLI = `
let buffer = '';
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  let at;
  while ((at = buffer.indexOf('\\n')) !== -1) {
    const message = JSON.parse(buffer.slice(0, at));
    buffer = buffer.slice(at + 1);
    if (message.id === undefined) continue;
    const result = message.method === 'initialize'
      ? { protocolVersion: message.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1' } }
      : { tools: [{ name: 'fake_' + process.argv.slice(2).join('_').replace(/[^a-z]/gi, ''), inputSchema: { type: 'object', properties: {} } }] };
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }) + '\\n');
  }
});
`;

describe('the plugin launcher', () => {
  let dir: string;
  let client: Client | undefined;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'acadus-launcher-'));
  });
  afterEach(async () => {
    await client?.close();
    client = undefined;
    await rm(dir, { recursive: true, force: true });
  });

  async function connect(env: Record<string, string>): Promise<Client> {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [LAUNCHER, dir],
      // No acadus on PATH and no npx: the launcher must not reach the network in a test.
      env: { PATH: path.join(dir, 'empty-bin'), ACADUS_MCP_NO_NPX: '1', ...env },
      stderr: 'pipe',
    });
    client = new Client({ name: 'test', version: '1' });
    await client.connect(transport);
    return client;
  }

  it('runs the command from the plugin option with mcp and the project folder', async () => {
    const fake = path.join(dir, 'fake-acadus.cjs');
    await writeFile(fake, FAKE_CLI);
    const c = await connect({ ACADUS_CLI: fake });
    expect(c.getServerVersion()?.name).toBe('fake');
    const { tools } = await c.listTools();
    expect(tools[0]?.name).toMatch(/^fake_mcpproject/);
  });

  it('serves the install steps when no CLI starts', async () => {
    const c = await connect({ ACADUS_CLI: path.join(dir, 'missing.cjs') });
    expect(c.getInstructions()).toContain('npm install -g @acadus-io/cli');
    const { tools } = await c.listTools();
    expect(tools.map((t) => t.name)).toEqual(['acadus_status']);
    const result = (await c.callTool({ name: 'acadus_status', arguments: {} })) as {
      isError?: boolean;
      content: { text: string }[];
    };
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('missing.cjs');
    expect(result.content[0]?.text).toContain('/plugin configure acadus@acadus');
  });
});
