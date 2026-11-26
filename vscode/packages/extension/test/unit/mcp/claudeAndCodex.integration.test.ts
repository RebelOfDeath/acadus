import { execFile, spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestWorkspace } from '@acadus/core/testing';
import { runConnectAgents } from '../../../src/mcp/connectFlow';
import { startHostFixture, type HostFixture } from './support';

/**
 * Opt-in (`vitest.integration.config.mjs`): the real `claude` program lists the server that Connect Agents
 * wrote, as a health check. No model is called. `CLAUDE_CONFIG_DIR` and `HOME` point at temporary folders, so
 * the real `~/.claude.json` is never read or written. Skips when `claude` is not on PATH.
 */
const has = (name: string): boolean =>
  spawnSync(name, ['--version'], { encoding: 'utf8' }).status === 0;
// `claude mcp list` only checks the health of the configured servers; it calls no model. The program name is a
// variable because the ClaudeCliGuard test keeps agent command lines in the claude-cli engine.
const CLAUDE_PROGRAM = process.env['ACADUS_CLAUDE_PATH'] ?? 'claude';

let scratch: string;
let project: string;
let f: HostFixture | undefined;
beforeEach(async () => {
  scratch = await realpath(await mkdtemp(path.join(os.tmpdir(), 'acadus-claude-it-')));
  project = path.join(scratch, 'project');
  await mkdir(project, { recursive: true });
});
afterEach(async () => {
  await f?.close();
  f = undefined;
  await rm(scratch, { recursive: true, force: true });
});

/** Asynchronous on purpose: the server under test runs in this process and must keep answering. */
function claudeList(extraEnv: Record<string, string> = {}): Promise<string> {
  return new Promise((resolve) => {
    execFile(
      CLAUDE_PROGRAM,
      ['mcp', 'list'],
      {
        cwd: project,
        encoding: 'utf8',
        timeout: 90_000,
        env: { ...process.env, CLAUDE_CONFIG_DIR: scratch, HOME: scratch, ...extraEnv },
      },
      (_error, stdout, stderr) => resolve(`${stdout}${stderr}`),
    );
  });
}

describe.skipIf(!has(CLAUDE_PROGRAM))(
  'claude mcp list against the server that Connect Agents wrote',
  () => {
    it('shows acadus as connected, and as rejected after the token rotated', async () => {
      f = await startHostFixture({ acadus_status: async () => 'ok' });
      const t = createTestWorkspace({
        root: project,
        env: { homeDir: scratch, env: { CLAUDE_CONFIG_DIR: scratch } },
      });
      t.platform.prompts.willPickMany(['claude']).willNotify(undefined);
      const info = {
        url: f.server.url,
        token: f.token,
        serverName: 'acadus' as const,
        port: f.server.port,
        generation: 1,
      };
      await runConnectAgents({ workspace: t.workspace, info });
      const first = await claudeList();
      expect(first, f.logs.join('\n')).toMatch(/acadus: .*Connected/);

      f.server.setToken('another-token-value');
      expect(await claudeList()).toMatch(/401|reject|Failed|Unauthorized/i);

      t.platform.prompts.willPickMany(['claude']).willNotify(undefined);
      await runConnectAgents({
        workspace: t.workspace,
        info: { ...info, token: 'another-token-value' },
      });
      expect(await claudeList()).toMatch(/acadus: .*Connected/);
    });
  },
);

describe.skipIf(!has('codex'))(
  'codex mcp add writes the server into a temporary CODEX_HOME',
  () => {
    it('lists the server with the token variable and no token', async () => {
      const codexHome = path.join(scratch, 'codex-home');
      await mkdir(codexHome, { recursive: true });
      await writeFile(path.join(codexHome, 'config.toml'), '');
      f = await startHostFixture({});
      const { registerWithCodex } = await import('../../../src/mcp/connectAgents');
      const { NodeProcessRunner, NodeEnvironment } = await import('@acadus/core');
      const environment = new NodeEnvironment({
        homeDir: scratch,
        env: { ...process.env, HOME: scratch, CODEX_HOME: codexHome },
      });
      const result = await registerWithCodex({
        process: new NodeProcessRunner(environment),
        executable: 'codex',
        url: f.server.url,
        cwd: project,
        env: {},
      });
      expect(result.ok, result.message).toBe(true);
      const toml = (await import('node:fs/promises')).readFile(
        path.join(codexHome, 'config.toml'),
        'utf8',
      );
      const text = await toml;
      expect(text).toContain('[mcp_servers.acadus]');
      expect(text).toContain(f.server.url);
      expect(text).toContain('ACADUS_MCP_TOKEN');
      expect(text).not.toContain(f.token);
    });
  },
);
