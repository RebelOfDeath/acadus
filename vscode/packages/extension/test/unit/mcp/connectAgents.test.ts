/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-assignment */
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestWorkspace } from '@acadus/core/testing';
import {
  ClaudeConfigError,
  claudeConfigPath,
  registerWithClaudeCode,
  registerWithCodex,
} from '../../../src/mcp/connectAgents';
import { runConnectAgents } from '../../../src/mcp/connectFlow';
import type { McpServiceInfo } from '../../../src/mcp/McpService';

let scratch: string;
let home: string;
let project: string;
beforeEach(async () => {
  scratch = await mkdtemp(path.join(os.tmpdir(), 'acadus-connect-'));
  home = path.join(scratch, 'home dir é');
  project = path.join(scratch, 'my project');
  await mkdir(home, { recursive: true });
  await mkdir(project, { recursive: true });
});
afterEach(async () => {
  await rm(scratch, { recursive: true, force: true });
});

const URL_ = 'http://127.0.0.1:5555/mcp';
const TOKEN = 'secret-token-value';
const env = (extra: Record<string, string> = {}) => ({
  homeDir: home,
  getEnv: (name: string) => extra[name],
});
const readConfig = async (file: string) =>
  JSON.parse(await readFile(file, 'utf8')) as Record<string, any>;

describe('Connect Agents: Claude Code local scope (AGT-30, decision L16)', () => {
  it('writes the entry of this project into ~/.claude.json and keeps everything else', async () => {
    const file = path.join(home, '.claude.json');
    await writeFile(
      file,
      JSON.stringify({
        userID: 'u',
        projects: { '/other': { allowedTools: ['x'], mcpServers: { a: {} } } },
      }),
    );
    const result = await registerWithClaudeCode({
      env: env(),
      projectRoot: project,
      url: URL_,
      token: TOKEN,
    });
    expect(result.changed).toBe(true);
    expect(result.configPath).toBe(file);
    const config = await readConfig(file);
    expect(config.userID).toBe('u');
    expect(config.projects['/other']).toEqual({ allowedTools: ['x'], mcpServers: { a: {} } });
    const key = Object.keys(config.projects).find((k) => k !== '/other')!;
    expect(config.projects[key].mcpServers.acadus).toEqual({
      type: 'http',
      url: URL_,
      headers: { Authorization: `Bearer ${TOKEN}` },
    });
  });

  it('keeps the project entry fields and the other servers of the project', async () => {
    const file = path.join(home, '.claude.json');
    await registerWithClaudeCode({ env: env(), projectRoot: project, url: URL_, token: TOKEN });
    const key = Object.keys((await readConfig(file)).projects)[0]!;
    const config = await readConfig(file);
    config.projects[key].hasTrustDialogAccepted = true;
    config.projects[key].mcpServers.other = { type: 'stdio', command: 'x' };
    await writeFile(file, JSON.stringify(config));
    await registerWithClaudeCode({ env: env(), projectRoot: project, url: URL_, token: 'next' });
    const after = (await readConfig(file)).projects[key];
    expect(after.hasTrustDialogAccepted).toBe(true);
    expect(after.mcpServers.other).toEqual({ type: 'stdio', command: 'x' });
    expect(after.mcpServers.acadus.headers.Authorization).toBe('Bearer next');
  });

  it('uses CLAUDE_CONFIG_DIR when it is set, and creates the file with permissions for the user only', async () => {
    const dir = path.join(scratch, 'claude-cfg');
    const result = await registerWithClaudeCode({
      env: env({ CLAUDE_CONFIG_DIR: dir }),
      projectRoot: project,
      url: URL_,
      token: TOKEN,
    });
    expect(result.configPath).toBe(path.join(dir, '.claude.json'));
    expect(claudeConfigPath(env({ CLAUDE_CONFIG_DIR: dir }))).toBe(result.configPath);
    expect(claudeConfigPath(env({ CLAUDE_CONFIG_DIR: '  ' }))).toBe(
      path.join(home, '.claude.json'),
    );
    if (process.platform !== 'win32') {
      expect((await stat(result.configPath)).mode & 0o777).toBe(0o600);
    }
  });

  it('keeps the permissions of an existing file and leaves no temporary file', async () => {
    const file = path.join(home, '.claude.json');
    await writeFile(file, '{}');
    if (process.platform !== 'win32') await chmod(file, 0o640);
    await registerWithClaudeCode({ env: env(), projectRoot: project, url: URL_, token: TOKEN });
    if (process.platform !== 'win32') expect((await stat(file)).mode & 0o777).toBe(0o640);
    const { readdir } = await import('node:fs/promises');
    expect((await readdir(home)).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  });

  it('says nothing changed when the entry is already there, and rewrites it for a new token', async () => {
    const args = { env: env(), projectRoot: project, url: URL_ };
    expect((await registerWithClaudeCode({ ...args, token: TOKEN })).changed).toBe(true);
    expect((await registerWithClaudeCode({ ...args, token: TOKEN })).changed).toBe(false);
    expect((await registerWithClaudeCode({ ...args, token: 'rotated' })).changed).toBe(true);
  });

  it('keys the entry by the real path of the project (a symlinked folder)', async () => {
    if (process.platform === 'win32') return;
    const { symlink, realpath } = await import('node:fs/promises');
    const link = path.join(scratch, 'link');
    await symlink(project, link);
    const result = await registerWithClaudeCode({
      env: env(),
      projectRoot: link,
      url: URL_,
      token: TOKEN,
    });
    expect(result.projectKey).toBe(await realpath(project));
  });

  it('never touches a configuration it does not understand', async () => {
    const file = path.join(home, '.claude.json');
    for (const bad of ['{not json', '[]', '{"projects": []}', '{"projects": {"X": 1}}']) {
      await writeFile(file, bad);
      const args = { env: env(), projectRoot: project, url: URL_, token: TOKEN };
      if (bad === '{"projects": {"X": 1}}') {
        // the entry of this project is missing, so this one is fine
        await expect(registerWithClaudeCode(args)).resolves.toBeDefined();
        continue;
      }
      await expect(registerWithClaudeCode(args)).rejects.toBeInstanceOf(ClaudeConfigError);
      expect(await readFile(file, 'utf8')).toBe(bad);
    }
    await writeFile(file, JSON.stringify({ projects: { [path.resolve(project)]: 5 } }));
    const real = await import('node:fs/promises').then((m) => m.realpath(project));
    await writeFile(file, JSON.stringify({ projects: { [real]: 5 } }));
    await expect(
      registerWithClaudeCode({ env: env(), projectRoot: project, url: URL_, token: TOKEN }),
    ).rejects.toThrow(/is not an object/);
  });

  it('does not write a committed .mcp.json', async () => {
    await registerWithClaudeCode({ env: env(), projectRoot: project, url: URL_, token: TOKEN });
    await expect(stat(path.join(project, '.mcp.json'))).rejects.toThrow();
  });
});

describe('Connect Agents: Codex', () => {
  it('removes an older entry and adds the server with the token variable, never the token', async () => {
    const { platform } = createTestWorkspace();
    platform.process.provide('codex', '/usr/bin/codex');
    platform.process.when(['/usr/bin/codex', 'mcp', 'remove', 'acadus'], {
      exitCode: 1,
      stderr: 'no such server',
    });
    platform.process.when(
      [
        '/usr/bin/codex',
        'mcp',
        'add',
        'acadus',
        '--url',
        URL_,
        '--bearer-token-env-var',
        'ACADUS_MCP_TOKEN',
      ],
      {
        exitCode: 0,
      },
    );
    const result = await registerWithCodex({
      process: platform.process,
      executable: 'codex',
      url: URL_,
      cwd: project,
      env: {},
    });
    expect(result.ok).toBe(true);
    expect(platform.process.calls.map((c) => c.argv.slice(1))).toEqual([
      ['mcp', 'remove', 'acadus'],
      ['mcp', 'add', 'acadus', '--url', URL_, '--bearer-token-env-var', 'ACADUS_MCP_TOKEN'],
    ]);
    expect(JSON.stringify(platform.process.calls)).not.toContain(TOKEN);
  });

  it('says so when Codex is missing, and reports the first line of a failure', async () => {
    const { platform } = createTestWorkspace();
    const missing = await registerWithCodex({
      process: platform.process,
      executable: 'codex',
      url: URL_,
      cwd: project,
      env: {},
    });
    expect(missing).toMatchObject({ ok: false });
    expect(missing.message).toContain('Codex was not found');
    platform.process.provide('codex', '/usr/bin/codex');
    platform.process.when(['/usr/bin/codex', 'mcp', 'remove', '*'], { exitCode: 0 });
    platform.process.when(['/usr/bin/codex', 'mcp', 'add', '**'], {
      exitCode: 2,
      stderr: 'bad flag\nusage...',
    });
    const failed = await registerWithCodex({
      process: platform.process,
      executable: 'codex',
      url: URL_,
      cwd: project,
      env: {},
    });
    expect(failed).toEqual({ ok: false, message: 'codex mcp add failed: bad flag' });
  });
});

describe('Connect Agents flow', () => {
  const info: McpServiceInfo = {
    url: URL_,
    token: TOKEN,
    serverName: 'acadus',
    port: 5555,
    generation: 1,
  };

  function flowEnv(extra: Record<string, string> = {}) {
    const t = createTestWorkspace({ root: project, env: { homeDir: home, env: extra } });
    return t;
  }

  it('connects Claude Code for this project after the user picked it, and shows the result without the token', async () => {
    const t = flowEnv();
    t.platform.prompts.willPickMany(['claude']).willNotify(undefined);
    const result = await runConnectAgents({ workspace: t.workspace, info });
    expect(result?.claude).toBe('registered');
    const config = await readConfig(path.join(home, '.claude.json'));
    expect(
      Object.values(config.projects as Record<string, any>)[0].mcpServers.acadus.headers
        .Authorization,
    ).toBe(`Bearer ${TOKEN}`);
    const shown = JSON.stringify(t.platform.prompts.calls.filter((c) => c.method === 'notify'));
    expect(shown).not.toContain(TOKEN);
    expect(result?.lines.join('\n')).toContain('Claude Code: the acadus server is set for');
  });

  it('does nothing when the user dismisses or picks nothing', async () => {
    const t = flowEnv();
    t.platform.prompts.willPickMany(undefined);
    expect(await runConnectAgents({ workspace: t.workspace, info })).toBeUndefined();
    t.platform.prompts.willPickMany([]);
    expect(await runConnectAgents({ workspace: t.workspace, info })).toBeUndefined();
    await expect(stat(path.join(home, '.claude.json'))).rejects.toThrow();
  });

  it('reports an unreadable Claude configuration and still handles Codex', async () => {
    const t = flowEnv();
    await writeFile(path.join(home, '.claude.json'), '{broken');
    t.platform.process.provide('codex', '/usr/bin/codex');
    t.platform.process.when(['/usr/bin/codex', 'mcp', 'remove', '*'], { exitCode: 0 });
    t.platform.process.when(['/usr/bin/codex', 'mcp', 'add', '**'], { exitCode: 0 });
    t.platform.prompts.willPickMany(['claude', 'codex']).willNotify(undefined);
    const result = await runConnectAgents({ workspace: t.workspace, info });
    expect(result).toMatchObject({ claude: 'failed', codex: 'registered' });
    expect(result?.lines.join('\n')).toContain('is not valid JSON');
    expect(result?.lines.join('\n')).toContain('export ACADUS_MCP_URL=');
    expect(result?.lines.join('\n')).not.toContain(TOKEN);
    expect(await readFile(path.join(home, '.claude.json'), 'utf8')).toBe('{broken');
  });

  it('offers Copy Token and copies it only when asked', async () => {
    const t = flowEnv();
    const copied: string[] = [];
    t.platform.prompts.willPickMany(['claude']).willNotify('copy-token');
    await runConnectAgents({
      workspace: t.workspace,
      info,
      copyToClipboard: async (text) => void copied.push(text),
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(copied).toEqual([TOKEN]);
    const t2 = flowEnv();
    t2.platform.prompts.willPickMany(['claude']).willNotify(undefined);
    const other: string[] = [];
    await runConnectAgents({
      workspace: t2.workspace,
      info,
      copyToClipboard: async (text) => void other.push(text),
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(other).toEqual([]);
  });
});
