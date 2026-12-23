import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TempProject } from '@acadus/core/testing';
import type * as Host from '../src/host';
import { runMcp } from '../src/mcp/run';
import { findTikzEngine, type TikzEngineState } from '../src/tikzEngine';
import { cli, makeHome, type Sandbox, tinyProject } from './helpers';

const state = vi.hoisted(() => ({ tikz: undefined as TikzEngineState | undefined }));
vi.mock('../src/host', async (original) => {
  const host = await original<typeof Host>();
  return { ...host, tikzEngine: () => state.tikz ?? host.tikzEngine() };
});

const MISSING =
  'Diagram editing needs the package @acadus-io/tikz, which is not installed: run `npm install -g @acadus-io/cli @acadus-io/tikz`.';

describe('finding the diagram engine', () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'acadus-tikz-'));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  async function file(relative: string, text = ''): Promise<void> {
    await mkdir(path.dirname(path.join(root, relative)), { recursive: true });
    await writeFile(path.join(root, relative), text);
  }

  const installed = (version: string): Promise<void> =>
    file(
      'lib/node_modules/@acadus-io/tikz/package.json',
      JSON.stringify({ name: '@acadus-io/tikz', version }),
    );
  /** Where the CLI bundle is after a global install. */
  const installedCli = (): string => path.join(root, 'lib/node_modules/@acadus-io/cli/dist');

  it('finds the package installed beside the CLI, and a patch release may differ', async () => {
    await installed('3.2.1');
    const found = findTikzEngine(installedCli(), '3.2.0');
    expect(found).toMatchObject({ available: true, version: '3.2.1' });
    expect(found.available && found.file.endsWith(path.join('tikz', 'engine.mjs'))).toBe(true);
  });

  it('says how to install it when it is not there', () => {
    expect(findTikzEngine(installedCli(), '3.2.0')).toEqual({ available: false, reason: MISSING });
  });

  it('refuses another minor version and names both', async () => {
    await installed('3.1.4');
    const found = findTikzEngine(installedCli(), '3.2.0');
    expect(found.available).toBe(false);
    expect(!found.available && found.reason).toBe(
      '@acadus-io/tikz 3.1.4 does not fit acadus 3.2.0: update both with `npm install -g @acadus-io/cli@latest @acadus-io/tikz@latest`.',
    );
  });

  it('uses the workspace build in a checkout', async () => {
    await file('packages/tikz-engine/package.json', '{"name":"@acadus/tikz-engine"}');
    await file('packages/tikz-engine/dist/engine.mjs');
    expect(findTikzEngine(path.join(root, 'packages/cli/dist'), '3.2.0')).toEqual({
      available: true,
      file: path.join(root, 'packages/tikz-engine/dist/engine.mjs'),
      version: null,
    });
  });
});

describe('a CLI without the diagram engine', () => {
  let project: TempProject;
  let home: Sandbox;
  beforeEach(async () => {
    state.tikz = { available: false, reason: MISSING };
    project = await tinyProject();
    home = await makeHome();
  });
  afterEach(async () => {
    state.tikz = undefined;
    await project.dispose();
    await home.dispose();
  });

  const environment = (): { env: NodeJS.ProcessEnv; homeDir: string } => ({
    env: { PATH: process.env['PATH'], ACADUS_RUNNER_DEFAULT: 'built-in' },
    homeDir: home.home,
  });

  it('does not offer the diagram tools over MCP, and answers a call with the install command', async () => {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const finished = runMcp({
      ...environment(),
      projectDir: project.dir,
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      version: '9.9.9',
      transport: serverSide,
    });
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(clientSide);
    const { tools } = await client.listTools();
    expect(tools.filter((tool) => tool.name.startsWith('acadus_tikz_'))).toEqual([]);
    const result = (await client.callTool({ name: 'acadus_tikz_edit', arguments: {} })) as {
      isError?: boolean;
      content: { text: string }[];
    };
    expect(result).toMatchObject({ isError: true, content: [{ text: MISSING }] });
    const check = (await client.callTool({ name: 'acadus_check_environment', arguments: {} })) as {
      content: { text: string }[];
    };
    expect(JSON.parse(check.content[0]?.text ?? '{}')).toMatchObject({
      diagramEditing: { ok: false, detail: MISSING },
    });
    await client.close();
    await finished;
  });

  it('says the same on the command line', async () => {
    const run = (argv: string[]) => cli(argv, { cwd: project.dir, home: home.home });
    const called = await run(['tool', 'tikz_edit']);
    expect(called.code).toBe(1);
    expect(called.stderr).toContain(MISSING);
    const listed = await run(['tool', '--list']);
    expect(listed.stdout).toContain('acadus_status');
    expect(listed.stdout).not.toContain('acadus_tikz_');
  });
});
