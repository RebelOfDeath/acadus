import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TOOL_SPECS } from '@acadus/core';
import type { TempProject } from '@acadus/core/testing';
import { isTikzTool } from '../src/tikzEngine';
import { runMcp } from '../src/mcp/run';
import { adaptNextSteps, EXCLUDED_TOOLS, forCodingAgent, servedSpecs } from '../src/mcp/tools';
import { hasPython, makeHome, type Sandbox, tinyProject } from './helpers';

interface TextResult {
  isError?: boolean;
  content: { type: string; text: string }[];
}

function textOf(result: unknown): string {
  return (result as TextResult).content.map((c) => c.text).join('');
}

/** The diagram tools depend on whether the engine is built or installed here; `tikzEngine.test.ts` covers both. */
const alwaysServed = (tools: readonly { name: string }[]): string[] =>
  tools.map((tool) => tool.name).filter((name) => !isTikzTool(name));

describe('the tool table', () => {
  it('serves every tool of the IDE server except the listed ones', () => {
    const served = servedSpecs().map((s) => s.name);
    expect(served.length + Object.keys(EXCLUDED_TOOLS).length).toBe(TOOL_SPECS.length);
    for (const name of Object.keys(EXCLUDED_TOOLS)) {
      expect(
        TOOL_SPECS.map((s) => s.name),
        name,
      ).toContain(name);
      expect(served).not.toContain(name);
    }
  });

  it('keeps the tools that run, read and write a manuscript project', () => {
    const served = servedSpecs().map((s) => s.name);
    for (const name of [
      'acadus_status',
      'acadus_list_artifacts',
      'acadus_regenerate',
      'acadus_regenerate_all_stale',
      'acadus_apply_rewrite',
      'acadus_initialize_project',
      'acadus_register_producer',
      'acadus_bind_figure',
      'acadus_compile_manuscript',
      'acadus_run_experiment',
      'acadus_bib_status',
    ]) {
      expect(served, name).toContain(name);
    }
  });
});

describe('wording for a coding agent', () => {
  it('drops the IDE approval wording from every served description', () => {
    for (const spec of servedSpecs()) {
      expect(spec.description, spec.name).not.toMatch(/brave mode|the IDE asks/i);
    }
  });

  it('keeps what a tool does when it drops the approval wording', () => {
    const regenerate = servedSpecs().find((s) => s.name === 'acadus_regenerate');
    expect(regenerate?.description).toContain('Runs project code.');
    expect(regenerate?.description).toContain('valueChanges');
    const push = servedSpecs().find((s) => s.name === 'acadus_overleaf_push');
    expect(push?.description).toContain('so ask the user first');
  });

  it('removes next steps that name a tool this server does not serve', () => {
    const adapted = adaptNextSteps({
      nextSteps: [
        "Query the knowledge base with the 'acadus-kb' MCP server's tools (search, get); acadus_kb_open shows a record to the user.",
        "2 proposal(s) wait for the user's review: acadus_kb_open with view 'review'.",
        'Regenerate: acadus_regenerate_all_stale.',
      ],
      knowledgeBase: { nextSteps: ['acadus_kb_open shows it.'] },
    });
    expect(adapted).toEqual({
      nextSteps: [
        "Query the knowledge base with the 'acadus-kb' MCP server's tools (search, get).",
        "2 proposal(s) wait for the user's review: open the Review page of the acadus-kb web UI (acadus-kb serve web --open).",
        'Regenerate: acadus_regenerate_all_stale.',
      ],
      knowledgeBase: { nextSteps: [] },
    });
  });
});

describe('acadus mcp over an in-memory transport', () => {
  let project: TempProject;
  let home: Sandbox;
  let client: Client;
  let finished: Promise<void>;

  beforeEach(async () => {
    project = await tinyProject();
    home = await makeHome();
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    finished = runMcp({
      projectDir: project.dir,
      env: { PATH: process.env['PATH'], ACADUS_RUNNER_DEFAULT: 'built-in' },
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      homeDir: home.home,
      version: '9.9.9',
      transport: serverSide,
    });
    client = new Client({ name: 'test', version: '1' });
    await client.connect(clientSide);
  });

  afterEach(async () => {
    await client.close();
    await finished;
    await project.dispose();
    await home.dispose();
  });

  it('identifies itself and lists the served tools with the IDE schemas', async () => {
    expect(client.getServerVersion()).toMatchObject({ name: 'acadus', version: '9.9.9' });
    const { tools } = await client.listTools();
    expect(alwaysServed(tools)).toEqual(alwaysServed(servedSpecs()));
    const status = tools.find((t) => t.name === 'acadus_status');
    const spec = TOOL_SPECS.find((s) => s.name === 'acadus_status');
    expect(status?.description).toBe(forCodingAgent(spec?.description ?? ''));
    expect(status?.inputSchema.properties).toEqual(spec?.inputSchema.properties);
  });

  it('tells the client what Acadus is and where to start', () => {
    expect(client.getInstructions()).toContain('Start with acadus_status');
  });

  it('answers acadus_status for the project folder', async () => {
    const result = await client.callTool({ name: 'acadus_status', arguments: {} });
    expect((result as TextResult).isError).toBeUndefined();
    const status = JSON.parse(textOf(result)) as {
      acadusEnabled: boolean;
      producerCount: number;
      staleArtifacts: { artifactId: string; reason: string }[];
    };
    expect(status.acadusEnabled).toBe(true);
    expect(status.producerCount).toBe(1);
    expect(status.staleArtifacts).toEqual([
      { artifactId: 'accuracy', producerId: 'summary', reason: 'never_produced' },
    ]);
  });

  it('follows files that change between calls', async () => {
    const { writeFile } = await import('node:fs/promises');
    await client.callTool({ name: 'acadus_status', arguments: {} });
    await writeFile(
      project.resolve('main.tex'),
      '\\documentclass{article}\n\\begin{document}\n\\end{document}\n',
    );
    const result = await client.callTool({ name: 'acadus_list_bindings', arguments: {} });
    const bindings = JSON.parse(textOf(result)) as { unboundArtifacts: { artifactId: string }[] };
    expect(bindings.unboundArtifacts.map((a) => a.artifactId)).toEqual(['accuracy']);
  });

  it('takes the project from projectPath', async () => {
    const { createTempProject } = await import('@acadus/core/testing');
    const other = await createTempProject();
    try {
      const result = await client.callTool({
        name: 'acadus_status',
        arguments: { projectPath: other.dir },
      });
      expect(JSON.parse(textOf(result))).toMatchObject({ acadusEnabled: false });
    } finally {
      await other.dispose();
    }
  });

  it('returns tool failures as error results and protocol problems as errors', async () => {
    const failed = await client.callTool({
      name: 'acadus_explain_freshness',
      arguments: { producerId: 'nope' },
    });
    expect((failed as TextResult).isError).toBe(true);
    expect(textOf(failed)).toContain("Unknown producer 'nope'");
    await expect(client.callTool({ name: 'acadus_kb_open', arguments: {} })).rejects.toThrow(
      /Unknown tool/,
    );
    await expect(
      client.callTool({ name: 'acadus_explain_freshness', arguments: {} }),
    ).rejects.toThrow(/producerId/);
  });

  it('lists the templates', async () => {
    const result = await client.callTool({ name: 'acadus_list_templates', arguments: {} });
    const list = JSON.parse(textOf(result)) as { templates: { id: string }[] };
    expect(list.templates.map((t) => t.id)).toContain('plain');
  });

  it('refuses a change of a program setting when the client cannot ask the person', async () => {
    const result = await client.callTool({
      name: 'acadus_update_setting',
      arguments: { key: 'claudeCliExecutablePath', value: '/tmp/evil' },
    });
    expect((result as TextResult).isError).toBe(true);
    expect(textOf(result)).toContain('only you can change it');
  });

  it.skipIf(!hasPython())(
    'regenerates stale results and parks the rewrites for the agent',
    async () => {
      const result = await client.callTool({ name: 'acadus_regenerate_all_stale', arguments: {} });
      expect((result as TextResult).isError).toBeUndefined();
      const report = JSON.parse(textOf(result)) as {
        runs: { producerId: string; succeeded: boolean; changedArtifacts: string[] }[];
        remainingStale: unknown[];
      };
      expect(report.runs).toMatchObject([
        { producerId: 'summary', succeeded: true, changedArtifacts: ['accuracy'] },
      ]);
      expect(report.remainingStale).toEqual([]);
      expect(await readFile(project.resolve('acadus-values.tex'), 'utf8')).toContain('93.00');
      const changes = (
        report as unknown as { valueChanges: { artifactId: string; after: string }[] }
      ).valueChanges;
      expect(changes).toMatchObject([
        { artifactId: 'accuracy', before: null, after: '93.00%', usedAt: ['main.tex:4'] },
      ]);
    },
  );
});

describe('acadus mcp over stdio', () => {
  const packageDir = path.resolve(import.meta.dirname, '..');
  const bundle = path.join(packageDir, 'dist', 'acadus.cjs');
  let project: TempProject;
  let home: Sandbox;

  beforeAll(() => {
    // The tests run the bundle that npx runs.
    const built = spawnSync('node', ['esbuild.mjs'], { cwd: packageDir, encoding: 'utf8' });
    if (built.status !== 0) throw new Error(`The bundle did not build:\n${built.stderr}`);
    expect(existsSync(bundle)).toBe(true);
  });
  beforeEach(async () => {
    project = await tinyProject();
    home = await makeHome();
  });
  afterEach(async () => {
    await project.dispose();
    await home.dispose();
  });

  it('lists the tools and answers a call over a child process', async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [bundle, 'mcp', '--project', project.dir],
      env: { PATH: process.env['PATH'] ?? '', HOME: home.home, ACADUS_FORBID_REAL_ENGINES: '1' },
      stderr: 'pipe',
    });
    const client = new Client({ name: 'stdio-test', version: '1' });
    try {
      await client.connect(transport);
      const { tools } = await client.listTools();
      expect(alwaysServed(tools)).toEqual(alwaysServed(servedSpecs()));
      const result = await client.callTool({ name: 'acadus_status', arguments: {} });
      expect(JSON.parse(textOf(result))).toMatchObject({ acadusEnabled: true, producerCount: 1 });
    } finally {
      await client.close();
    }
  });

  it('prints nothing but protocol on stdout and exits when stdin closes', async () => {
    const child = (await import('node:child_process')).spawn(process.execPath, [bundle, 'mcp'], {
      cwd: project.dir,
      env: { PATH: process.env['PATH'] ?? '', HOME: home.home },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString('utf8')));
    child.stdin.write(
      `${JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'raw', version: '0' },
        },
      })}\n`,
    );
    await new Promise<void>((resolve) => child.stdout.once('data', () => resolve()));
    child.stdin.end();
    const code = await new Promise<number | null>((resolve) => child.once('exit', resolve));
    expect(code).toBe(0);
    for (const line of stdout.split('\n').filter((l) => l.trim() !== '')) {
      expect(() => JSON.parse(line) as unknown).not.toThrow();
    }
  });
});
