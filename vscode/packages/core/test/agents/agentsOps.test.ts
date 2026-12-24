import { describe, expect, it } from 'vitest';
import { AgentRole, ToolError } from '../../src';
import { AgentsOps, formatAgentJobRecord } from '../../src/agents';
import type { AgentJobRecord } from '../../src/model/agents';
import { FakeAgentEngine, createAgentTestWorkspace } from '../../src/testing';

const JOBS = '/project/.acadus/agent-jobs';

function setup() {
  const env = createAgentTestWorkspace();
  env.registry.register(
    new FakeAgentEngine(
      'claude-cli',
      new Set(['completion', 'agentic', 'mcp', 'claude_code_skills']),
    ),
  );
  env.registry.register(
    new FakeAgentEngine('codex-cli', new Set(['completion', 'agentic', 'mcp', 'streaming'])),
  );
  env.registry.register(
    new FakeAgentEngine('openai-compatible', new Set(['completion', 'structured_output'])),
  );
  const ops = new AgentsOps(env.workspace);
  const record = (id: string, parts: Partial<AgentJobRecord> & { finished: string }) => {
    const { finished, ...rest } = parts;
    const full: AgentJobRecord = {
      schema: 'acadus-agent-job/1',
      id,
      role: 'rewrite',
      kind: 'completion',
      engine: 'claude-cli',
      model: 'm',
      permissionProfile: 'read-only',
      mcpServers: [],
      status: 'succeeded',
      startedAt: '2026-10-31T10:00:00Z',
      finishedAt: finished,
      durationMs: 1500,
      costUsd: 0.25,
      inputTokens: 10,
      outputTokens: 20,
      cacheReadTokens: 300,
      cacheCreationTokens: 40,
      ...rest,
    };
    env.platform.fs.setFile(`${JOBS}/${id}.json`, formatAgentJobRecord(full));
  };
  const setRows = (rows: Record<string, { engine?: string; model?: string }>) =>
    env.platform.settings.update('acadus.agents.roles', rows, 'user');
  return { ...env, ops, record, setRows };
}

async function toolFailure(run: () => Promise<unknown>): Promise<ToolError> {
  try {
    await run();
  } catch (error) {
    expect(error).toBeInstanceOf(ToolError);
    return error as ToolError;
  }
  throw new Error('expected a tool error');
}

describe('AgentsOpsTest (AGT-52): acadus_agent_jobs', () => {
  it('testListsNewestFirstWithAllTheFields', async () => {
    const { ops, record } = setup();
    record('a', { finished: '2026-10-31T10:00:02Z' });
    record('b', {
      role: 'template-migration',
      status: 'failed',
      finished: '2026-10-31T10:00:09Z',
      error: 'The engine did not answer',
    });
    record('c', { finished: '2026-10-31T10:00:05Z' });

    const report = await ops.jobs(null, null, 20);

    expect(report.jobs.map((j) => j.id)).toEqual(['b', 'c', 'a']);
    expect(report.matching).toBe(3);
    expect(report.unreadable).toBe(0);
    expect(report.jobs[0]).toEqual({
      id: 'b',
      role: 'template-migration',
      kind: 'completion',
      engine: 'claude-cli',
      model: 'm',
      status: 'failed',
      startedAt: '2026-10-31T10:00:00Z',
      finishedAt: '2026-10-31T10:00:09Z',
      durationMs: 1500,
      permissionProfile: 'read-only',
      costUsd: 0.25,
      inputTokens: 10,
      outputTokens: 20,
      cacheReadTokens: 300,
      cacheCreationTokens: 40,
      changedFiles: null,
      error: 'The engine did not answer',
    });
  });

  it('records with the same finish time sort by id, newest id first', async () => {
    const { ops, record } = setup();
    record('a', { finished: '2026-10-31T10:00:02Z' });
    record('b', { finished: '2026-10-31T10:00:02Z' });
    expect((await ops.jobs(null, null, 20)).jobs.map((j) => j.id)).toEqual(['b', 'a']);
  });

  it('testFiltersByRoleAndStatusAndAppliesTheLimitAfterMatching', async () => {
    const { ops, record } = setup();
    record('a', { finished: '2026-10-31T10:00:01Z' });
    record('b', { status: 'timed_out', finished: '2026-10-31T10:00:02Z' });
    record('c', { role: 'template-migration', finished: '2026-10-31T10:00:03Z' });
    record('d', { status: 'failed', finished: '2026-10-31T10:00:04Z' });

    expect((await ops.jobs('rewrite', null, 20)).jobs.map((j) => j.id)).toEqual(['d', 'b', 'a']);
    expect((await ops.jobs(null, 'timed-out', 20)).jobs.map((j) => j.id)).toEqual(['b']);
    expect((await ops.jobs('rewrite', 'TIMED_OUT', 20)).jobs.map((j) => j.id)).toEqual(['b']);
    const limited = await ops.jobs('rewrite', null, 2);
    expect(limited.jobs.map((j) => j.id)).toEqual(['d', 'b']);
    expect(limited.matching, 'matching counts before the limit').toBe(3);
    expect((await ops.jobs('plan', null, 20)).jobs).toEqual([]);
  });

  it('blank filters mean no filter', async () => {
    const { ops, record } = setup();
    record('a', { finished: '2026-10-31T10:00:01Z' });
    expect((await ops.jobs('  ', '', 20)).jobs).toHaveLength(1);
  });

  it('testUnreadableAndForeignFilesAreCountedNotFatal', async () => {
    const { ops, record, platform } = setup();
    record('a', { finished: '2026-10-31T10:00:01Z' });
    platform.fs.setFile(`${JOBS}/broken.json`, '{ not json');
    platform.fs.setFile(`${JOBS}/notes.txt`, 'ignored');
    platform.fs.setFile(`${JOBS}/partial.json.tmp`, '{}');
    platform.fs.setFile(`${JOBS}/.a.123.tmp`, '{}');
    platform.fs.setFile(`${JOBS}/foreign.json`, '{"hello":"world"}');
    platform.fs.setFile(`${JOBS}/array.json`, '[1,2]');

    const report = await ops.jobs(null, null, 20);
    expect(report.jobs.map((j) => j.id)).toEqual(['a']);
    expect(report.unreadable).toBe(3);
  });

  it('FIXED (L1): a .summary.json file is not a job record and is not counted as unreadable', async () => {
    const { ops, record, platform } = setup();
    record('a', { finished: '2026-10-31T10:00:01Z' });
    platform.fs.setFile(
      `${JOBS}/a.summary.json`,
      '{"summary":"what the implement job did","deviations":[]}',
    );
    platform.fs.setFile(`${JOBS}/b.summary.json`, '{ not json');
    const report = await ops.jobs(null, null, 20);
    expect(report.jobs.map((j) => j.id)).toEqual(['a']);
    expect(report.unreadable).toBe(0);
    expect(report.matching).toBe(1);
  });

  it('testRecordsWithFieldsFromALaterVersionStillRead', async () => {
    const { ops, platform } = setup();
    platform.fs.setFile(
      `${JOBS}/x.json`,
      '{"schema":"acadus-agent-job/2","id":"x","role":"rewrite","kind":"completion","engine":"e","permissionProfile":"read-only",' +
        '"status":"succeeded","startedAt":"s","finishedAt":"2026-10-31T10:00:00Z","durationMs":1,"newField":true}',
    );
    expect((await ops.jobs(null, null, 5)).jobs.map((j) => j.id)).toEqual(['x']);
  });

  it('a record written by the Kotlin plugin (no nullable keys at all) reads', async () => {
    const { ops, platform } = setup();
    platform.fs.setFile(
      `${JOBS}/rewrite-1.json`,
      `{
    "schema": "acadus-agent-job/1",
    "id": "rewrite-1",
    "role": "rewrite",
    "kind": "completion",
    "engine": "claude-cli",
    "permissionProfile": "read-only",
    "mcpServers": [],
    "status": "succeeded",
    "startedAt": "2026-10-31T10:00:00.123456Z",
    "finishedAt": "2026-10-31T10:00:01.5Z",
    "durationMs": 1377
}
`,
    );
    const [job] = (await ops.jobs(null, null, 5)).jobs;
    expect(job).toMatchObject({
      id: 'rewrite-1',
      model: null,
      costUsd: null,
      changedFiles: null,
      error: null,
    });
  });

  it('testNoRecordsYetIsAnEmptyList', async () => {
    const { ops } = setup();
    expect(await ops.jobs(null, null, 20)).toEqual({ matching: 0, unreadable: 0, jobs: [] });
  });

  it('a jobs folder that is a file is an empty list, not an error', async () => {
    const env = createAgentTestWorkspace({ files: { '/project/.acadus/agent-jobs': 'oops' } });
    expect(await new AgentsOps(env.workspace).jobs(null, null, 20)).toMatchObject({ jobs: [] });
  });

  it('testBadArgumentsAreToolErrors', async () => {
    const { ops } = setup();
    for (const limit of [0, -1, 201, 1.5, Number.NaN]) {
      const e = await toolFailure(() => ops.jobs(null, null, limit));
      expect(e.message).toContain('1 to 200');
    }
    const e = await toolFailure(() => ops.jobs(null, 'done', 5));
    expect(e.message).toBe(
      "Unknown status 'done'. Statuses: succeeded, failed, timed_out, cancelled, invalid_output.",
    );
  });

  it('reads from the folder a test names', async () => {
    const env = createAgentTestWorkspace();
    env.platform.fs.setFile(
      '/elsewhere/a.json',
      formatAgentJobRecord({
        schema: 'acadus-agent-job/1',
        id: 'a',
        role: 'plan',
        kind: 'completion',
        engine: 'e',
        permissionProfile: 'read-only',
        mcpServers: [],
        status: 'failed',
        startedAt: 's',
        finishedAt: 'f',
        durationMs: 1,
      }),
    );
    expect(
      (await new AgentsOps(env.workspace, '/elsewhere').jobs(null, null, 5)).jobs,
    ).toHaveLength(1);
  });
});

describe('AgentsOpsTest (AGT-52): acadus_agent_engines', () => {
  it('testEnginesListsCapabilitiesAndRolesWithoutCheckingByDefault', async () => {
    const { ops, setRows } = setup();
    await setRows({ plan: { engine: 'fake', model: 'plan-model' } });
    const report = await ops.engines(false, null);

    const ids = report.engines.map((e) => e.id);
    expect(ids).toEqual(
      expect.arrayContaining(['claude-cli', 'codex-cli', 'openai-compatible', 'fake']),
    );
    expect(report.engines.every((e) => e.available === null && e.detail === null)).toBe(true);
    const claude = report.engines.find((e) => e.id === 'claude-cli');
    expect(claude?.capabilities).toEqual(expect.arrayContaining(['claude code skills', 'agentic']));
    expect(report.engines.find((e) => e.id === 'openai-compatible')?.capabilities).toEqual([
      'completion',
      'structured output',
    ]);
    expect(report.defaultEngine).toBe('fake');
    const plan = report.roles.find((r) => r.role === AgentRole.PLAN);
    expect(plan).toEqual({
      role: 'plan',
      engine: 'fake',
      model: 'plan-model',
      engineInstalled: true,
    });
    expect(report.roles.map((r) => r.role)).toEqual([...AgentRole.ALL]);
  });

  it('testCheckRunsTheEnginesOwnCheckAndReportsWhatItSays', async () => {
    const { ops, fake } = setup();
    fake.status = { available: false, reason: 'fake is down', detail: 'fake is down' };
    const report = await ops.engines(true, 'fake');
    expect(report.engines).toEqual([
      {
        id: 'fake',
        capabilities: ['completion', 'agentic', 'mcp', 'claude code skills'],
        available: false,
        detail: 'fake is down',
      },
    ]);
  });

  it('check hands claude-cli the path after conf layering, and the other engines nothing', async () => {
    const { ops, registry, platform } = setup();
    platform.fs.setFile(
      '/home/tester/.acadus/acadus.conf',
      'acadus.agents.default-engine = "fake"\nacadus.ai.claude-cli.executable-path = "/conf/claude"\n',
    );
    await ops.engines(true, null);
    const claude = registry.find('claude-cli') as FakeAgentEngine;
    const codex = registry.find('codex-cli') as FakeAgentEngine;
    expect(claude.checks).toEqual(['/conf/claude']);
    expect(codex.checks).toEqual([undefined]);
  });

  it('testARoleOnAnEngineThatIsNotInstalledSaysSo', async () => {
    const { ops, setRows } = setup();
    await setRows({ implement: { engine: 'gone' } });
    const implement = (await ops.engines(false, null)).roles.find((r) => r.role === 'implement');
    expect(implement).toMatchObject({ engine: 'gone', engineInstalled: false });
  });

  it('testUnknownEngineFilterIsAToolError', async () => {
    const { ops } = setup();
    const e = await toolFailure(() => ops.engines(true, 'nope'));
    expect(e.message).toBe(
      "No agent engine called 'nope'. Installed engines: fake, claude-cli, codex-cli, openai-compatible.",
    );
  });

  it('AGT-02: the report resolves every role the way the service does', async () => {
    const { ops, platform, agents } = setup();
    await platform.settings.update('acadus.ai.backend', 'http', 'user');
    const report = await ops.engines(false, null);
    for (const info of report.roles) {
      const resolved = await agents.resolve(info.role);
      expect(info.engine).toBe(resolved.engineId);
      expect(info.model).toBe(resolved.model);
    }
    expect(report.roles.find((r) => r.role === 'rewrite')?.engine).toBe('openai-compatible');
  });
});
