import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
/** The launcher the Claude Code plugin starts its MCP server with (`claude/acadus/bin/acadus-mcp.mjs`). */
const LAUNCHER = path.join(REPO, 'claude/acadus/bin/acadus-mcp.mjs');
/** The copy in the Codex plugin, which scripts/sync-codex-plugins.py writes. */
const CODEX_LAUNCHER = path.join(REPO, 'codex/acadus/bin/acadus-mcp.mjs');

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
      ? { protocolVersion: message.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1' }, instructions: 'Fake tools.' }
      : message.method === 'tools/call'
        ? { content: [{ type: 'text', text: JSON.stringify(message.params.arguments) }] }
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

  async function connect(
    env: Record<string, string>,
    args: string[] = [LAUNCHER, dir],
  ): Promise<Client> {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args,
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

  describe('in Codex', () => {
    // Codex starts plugin servers in the plugin's folder with PLUGIN_ROOT and PLUGIN_DATA, and no project.
    const codexEnv = (extra: Record<string, string>): Record<string, string> => ({
      ACADUS_MCP_CLIENT: 'codex',
      PLUGIN_ROOT: path.dirname(path.dirname(CODEX_LAUNCHER)),
      PLUGIN_DATA: dir,
      ...extra,
    });

    it('asks for projectPath on a call without one and passes the others on', async () => {
      const fake = path.join(dir, 'fake-acadus.cjs');
      await writeFile(fake, FAKE_CLI);
      const c = await connect(codexEnv({ ACADUS_CLI: fake }), [CODEX_LAUNCHER]);
      expect(c.getInstructions()).toContain('Fake tools.');
      expect(c.getInstructions()).toContain('Pass projectPath');
      const bare = (await c.callTool({ name: 'acadus_status', arguments: {} })) as {
        isError?: boolean;
        content: { text: string }[];
      };
      expect(bare.isError).toBe(true);
      expect(bare.content[0]?.text).toContain('Call acadus_status again with projectPath');
      const named = (await c.callTool({
        name: 'acadus_status',
        arguments: { projectPath: '/some/project' },
      })) as {
        content: { text: string }[];
      };
      expect(JSON.parse(named.content[0]?.text ?? '{}')).toEqual({ projectPath: '/some/project' });
    });

    it('serves the CLI in the plugin data folder and not in the plugin folder', async () => {
      const fake = path.join(dir, 'fake-acadus.cjs');
      await writeFile(fake, FAKE_CLI);
      const c = await connect(codexEnv({ ACADUS_CLI: fake }), [CODEX_LAUNCHER]);
      const { tools } = await c.listTools();
      const expected = `fake_mcpproject${dir.replace(/[^a-z]/gi, '')}`;
      expect(tools[0]?.name).toBe(expected);
    });

    it('names the Codex steps when no CLI starts', async () => {
      const c = await connect(codexEnv({ ACADUS_CLI: path.join(dir, 'missing.cjs') }), [
        CODEX_LAUNCHER,
      ]);
      const result = (await c.callTool({ name: 'acadus_status', arguments: {} })) as {
        content: { text: string }[];
      };
      expect(result.content[0]?.text).toContain('codex mcp add acadus');
      expect(result.content[0]?.text).not.toContain('/plugin configure');
    });

    it('is the same file as the Claude Code launcher', async () => {
      const [claude, codex] = await Promise.all([
        readFile(LAUNCHER, 'utf8'),
        readFile(CODEX_LAUNCHER, 'utf8'),
      ]);
      expect(codex).toBe(claude);
    });
  });
});
