import { describe, expect, it } from 'vitest';
import {
  AgentEngineRegistryKey,
  AgentRole,
  type AgentEngine,
  type AgentJob,
  type AgentJobRecord,
  type AgentHandle,
  NO_OPERATION,
  CancellationTokenSource,
  type Settings,
} from '../../src';
import { newAgentJob, newJobId, profileName } from '../../src/agents';
import { FakeAgentEngine, createAgentTestWorkspace } from '../../src/testing';

type Rows = Record<string, { engine?: string; model?: string }>;

function setup(options: Parameters<typeof createAgentTestWorkspace>[0] = {}) {
  const env = createAgentTestWorkspace(options);
  const setRows = async (rows: Rows) =>
    env.platform.settings.update('acadus.agents.roles', rows, 'user');
  const recordsDir = '/project/.acadus/agent-jobs';
  const records = async () => {
    try {
      return (await env.platform.fs.readDir(recordsDir)).map((e) => e.name).sort();
    } catch {
      return [];
    }
  };
  const onlyRecord = async (): Promise<AgentJobRecord> => {
    const names = (await records()).filter((n) => n.endsWith('.json'));
    expect(names).toHaveLength(1);
    return JSON.parse(
      await env.platform.fs.readText(`${recordsDir}/${names[0]}`),
    ) as AgentJobRecord;
  };
  const completion = (
    prompt = 'hello',
    role: string = AgentRole.REWRITE,
    extra: Partial<AgentJob> = {},
  ): AgentJob => newAgentJob({ role, kind: 'completion', prompt, ...extra });
  const agentic = (
    prompt = 'do it',
    role: string = AgentRole.IMPLEMENT,
    extra: Partial<AgentJob> = {},
  ): AgentJob => newAgentJob({ role, kind: 'agentic', prompt, ...extra });
  return { ...env, setRows, records, onlyRecord, completion, agentic, recordsDir };
}

describe('AgentJob (AGT-01)', () => {
  it('a job with only role, kind and prompt gets the documented defaults', () => {
    const job = newAgentJob({ role: 'rewrite', kind: 'completion', prompt: 'p' });
    expect(job.id).toMatch(/^rewrite-\d{8}T\d{6}-[0-9a-f]{6}$/);
    expect(job.permissions).toEqual({ profile: 'read-only', allowedTools: [], deniedTools: [] });
    expect(job.output).toEqual({ type: 'text' });
    expect(job.limits).toEqual({});
    expect(job.mcp).toEqual([]);
    expect(job.needs).toEqual([]);
    expect(job.env).toEqual({});
    expect(job.limits.timeoutMs).toBeUndefined();
  });

  it('the id uses the local time of the given instant', () => {
    const at = new Date(2026, 10, 26, 9, 8, 7).getTime();
    expect(newJobId('plan', at)).toMatch(/^plan-20261126T090807-[0-9a-f]{6}$/);
  });

  it('keeps an id the caller gave and does not change the input job', () => {
    const input: AgentJob = { role: 'plan', kind: 'completion', prompt: 'x', id: 'mine' };
    expect(newAgentJob(input).id).toBe('mine');
    expect(input.permissions).toBeUndefined();
  });

  it('ids differ between two jobs in the same second', () => {
    const a = newJobId('rewrite', 5);
    const b = newJobId('rewrite', 5);
    expect(a).not.toBe(b);
  });

  it('profile names are the record spelling', () => {
    expect(profileName('edit-and-run')).toBe('edit-and-run');
  });
});

describe('AgentService role resolution', () => {
  it('testRoleWithoutARowUsesTheDefaultEngine', async () => {
    const { agents } = setup();
    expect(await agents.resolve(AgentRole.PLAN)).toEqual({
      role: 'plan',
      engineId: 'fake',
      model: null,
    });
  });

  it('testRoleRowChoosesEngineAndModel', async () => {
    const env = setup();
    const other = new FakeAgentEngine('other');
    env.registry.register(other);
    await env.setRows({ implement: { engine: 'other', model: 'big-model' } });

    const result = await env.agents.run(env.agentic());

    expect(result.status).toBe('succeeded');
    expect(env.fake.submitted).toHaveLength(0);
    expect(other.submitted).toHaveLength(1);
    expect(other.submitted[0]?.resolvedModel).toBe('big-model');
  });

  it('testJobModelOverrideWinsOverTheRow', async () => {
    const env = setup();
    await env.setRows({ implement: { model: 'from-row' } });
    await env.agents.run(env.agentic('do it', 'implement', { model: 'from-job' }));
    expect(env.fake.submitted[0]?.resolvedModel).toBe('from-job');
  });

  it('a blank job model counts as none', async () => {
    const env = setup();
    await env.setRows({ implement: { model: 'from-row' } });
    await env.agents.run(env.agentic('do it', 'implement', { model: '   ' }));
    expect(env.fake.submitted[0]?.resolvedModel).toBe('from-row');
  });

  it('testBlankRowFieldsFallBackToDefaults', async () => {
    const env = setup();
    await env.setRows({ plan: { engine: '  ', model: '' } });
    expect(await env.agents.resolve(AgentRole.PLAN)).toEqual({
      role: 'plan',
      engineId: 'fake',
      model: null,
    });
  });

  it('an unreadable settings value reads as the default and never throws', async () => {
    const env = setup();
    (env.platform.settings as unknown as { setRaw: (k: string, v: unknown) => void }).setRaw?.(
      'acadus.agents.roles',
      'not an object',
    );
    expect((await env.agents.resolve(AgentRole.PLAN)).engineId).toBe('fake');
  });
});

describe('AgentService refusals', () => {
  it('testUnknownEngineFailsNamingTheEngineAndWhereToChangeIt', async () => {
    const env = setup();
    await env.setRows({ plan: { engine: 'does-not-exist' } });
    const result = await env.agents.run(env.agentic('do it', AgentRole.PLAN));

    expect(result.status).toBe('failed');
    const message = result.error ?? '';
    expect(message).toContain('does-not-exist');
    expect(message).toContain('fake');
    expect(message).toContain('plan');
    expect(message).toContain('acadus.agents.roles');
    expect(message).toBe(
      'The agent engine "does-not-exist" for the "plan" role is not installed. Installed engines: fake. Change it in the Acadus agent settings (acadus.agents.roles).',
    );
    expect((await env.onlyRecord()).status).toBe('failed');
  });

  it('testEngineMarkedAbsentFailsWithTheUnavailableTextAndItsReason', async () => {
    const env = setup();
    const registry = env.workspace.get(AgentEngineRegistryKey);
    const mark = registry.markAbsent('vscode-lm', 'no language model is available');
    await env.setRows({ rewrite: { engine: 'vscode-lm' } });
    const result = await env.agents.run(env.completion('hi', AgentRole.REWRITE));

    expect(result.status).toBe('failed');
    expect(result.error).toBe(
      'The agent engine "vscode-lm" is not available: no language model is available. Change the engine for the "rewrite" role in the Acadus agent settings (acadus.agents.roles), or fix the engine.',
    );
    expect(registry.ids()).not.toContain('vscode-lm');
    expect(await registry.check('vscode-lm')).toMatchObject({
      available: false,
      reason: 'no language model is available',
    });

    mark.dispose();
    const after = await env.agents.run(env.completion('hi', AgentRole.REWRITE));
    expect(after.error).toContain('is not installed');
  });

  it('testEngineThatCannotRunAgenticJobsIsRefused', async () => {
    const env = setup();
    const completionOnly = new FakeAgentEngine('chat', new Set(['completion']));
    env.registry.register(completionOnly);
    await env.setRows({ implement: { engine: 'chat' } });

    const result = await env.agents.run(env.agentic());

    expect(result.status).toBe('failed');
    expect(result.error).toContain('chat');
    expect(result.error).toContain('agentic');
    expect(completionOnly.submitted).toHaveLength(0);
    expect((await env.onlyRecord()).status).toBe('failed');
  });

  it('testMissingNeedIsRefusedWithTheReason', async () => {
    const env = setup();
    const noSkills = new FakeAgentEngine('plain', new Set(['completion', 'agentic']));
    env.registry.register(noSkills);
    await env.setRows({ 'citation-check': { engine: 'plain' } });

    const result = await env.agents.run(
      env.agentic('do it', AgentRole.CITATION_CHECK, { needs: ['claude_code_skills'] }),
    );

    expect(result.status).toBe('failed');
    expect(result.error).toContain('claude code skills');
    expect(noSkills.submitted).toHaveLength(0);
  });

  it('testMcpServersNeedTheMcpCapability', async () => {
    const env = setup();
    env.registry.register(new FakeAgentEngine('nomcp', new Set(['completion', 'agentic'])));
    await env.setRows({ plan: { engine: 'nomcp' } });

    const result = await env.agents.run(
      env.agentic('do it', AgentRole.PLAN, {
        mcp: [{ type: 'http', name: 'ide', url: 'http://localhost:1' }],
      }),
    );

    expect(result.status).toBe('failed');
    expect(result.error).toContain('mcp');
  });

  it('testUnavailableEngineFailsNamingEngineAndSettings', async () => {
    const env = setup();
    env.fake.behavior = (_job, handle) =>
      handle.complete({
        status: 'failed',
        text: '',
        error: 'binary missing',
        engineUnavailable: true,
      });
    const result = await env.agents.run(env.completion());

    expect(result.status).toBe('failed');
    expect(result.engineUnavailable).toBe(true);
    expect(result.error).toContain('"fake"');
    expect(result.error).toContain('binary missing');
    expect(result.error).toContain('rewrite');
    expect(result.error).toContain('acadus.agents.roles');
  });

  it('a failed result with no error text gets the generic failure message', async () => {
    const env = setup();
    env.fake.behavior = (_job, handle) =>
      handle.complete({ status: 'failed', text: '', error: '  ' });
    const result = await env.agents.run(env.completion());
    expect(result.error).toBe('The agent job failed: fake');
  });

  it('testEngineThatThrowsOnSubmitBecomesAFailedResult', async () => {
    const env = setup();
    const broken: AgentEngine = {
      id: 'broken',
      capabilities: new Set(['completion']),
      check: () => Promise.resolve({ available: false, reason: 'no', detail: 'no' }),
      submit: (): AgentHandle => {
        throw new Error('boom');
      },
    };
    env.registry.register(broken);
    await env.setRows({ rewrite: { engine: 'broken' } });

    const result = await env.agents.run(env.completion());

    expect(result.status).toBe('failed');
    expect(result.error).toContain('broken');
    expect(result.error).toContain('boom');
    expect(await env.records()).toHaveLength(1);
  });

  it('an engine that throws something that is not an Error still gives a result', async () => {
    const env = setup();
    env.registry.register({
      id: 'weird',
      capabilities: new Set(['completion']),
      check: () => Promise.resolve({ available: true, detail: '' }),
      submit: (): AgentHandle => {
        // eslint-disable-next-line @typescript-eslint/only-throw-error
        throw 'plain string';
      },
    });
    await env.setRows({ rewrite: { engine: 'weird' } });
    const result = await env.agents.run(env.completion());
    expect(result.error).toContain('plain string');
  });
});

describe('AgentService structured output', () => {
  const reportSchema = {
    type: 'json-schema' as const,
    schema:
      '{"type":"object","required":["checked","unresolved"],"properties":{"checked":{"type":"integer"},"unresolved":{"type":"array","items":{"type":"string"}}}}',
  };

  it('testReplyThatSatisfiesTheSchemaIsParsed', async () => {
    const env = setup();
    env.fake.reply('Here you go:\n```json\n{"checked": 3, "unresolved": ["a"]}\n```');
    const result = await env.agents.run(
      env.completion('hello', 'rewrite', { output: reportSchema }),
    );
    expect(result.status).toBe('succeeded');
    expect(result.parsed).toEqual({ checked: 3, unresolved: ['a'] });
  });

  it('testReplyThatBreaksTheSchemaIsInvalidOutputWithTheText', async () => {
    const env = setup();
    env.fake.reply('{"checked": "three", "unresolved": []}');
    const result = await env.agents.run(
      env.completion('hello', 'rewrite', { output: reportSchema }),
    );
    expect(result.status).toBe('invalid_output');
    expect(result.error).toContain('$.checked');
    expect(result.error).toBe(
      'The reply does not match the expected JSON shape: $.checked: expected integer, got string',
    );
    expect(result.text).toContain('three');
    expect(result.parsed).toBeUndefined();
  });

  it('testReplyWithoutJsonIsInvalidOutput', async () => {
    const env = setup();
    env.fake.reply('I could not find any problems.');
    const result = await env.agents.run(
      env.completion('hello', 'rewrite', { output: reportSchema }),
    );
    expect(result.status).toBe('invalid_output');
    expect(result.error).toBe('The reply was not JSON.');
  });

  it('testSchemaThatIsNotJsonFailsBeforeTheEngineRuns', async () => {
    const env = setup();
    const result = await env.agents.run(
      env.completion('hello', 'rewrite', { output: { type: 'json-schema', schema: '{nope' } }),
    );
    expect(result.status).toBe('failed');
    expect(result.error).toBe('The rewrite job has an output schema that is not valid JSON.');
    expect(env.fake.submitted).toHaveLength(0);
    expect((await env.onlyRecord()).status).toBe('failed');
  });

  it('testFailedJobsAreNotValidatedAgainstTheSchema', async () => {
    const env = setup();
    env.fake.fail('model down');
    const result = await env.agents.run(
      env.completion('hello', 'rewrite', { output: reportSchema }),
    );
    expect(result.status).toBe('failed');
    expect(result.error).toBe('model down');
  });

  it('a schema job whose reply is the JSON null is parsed as null', async () => {
    const env = setup();
    env.fake.reply('null');
    const result = await env.agents.run(
      env.completion('hello', 'rewrite', {
        output: { type: 'json-schema', schema: '{"type":"null"}' },
      }),
    );
    expect(result.status).toBe('succeeded');
    expect(result.parsed).toBeNull();
  });
});

describe('AgentService timeout and cancellation', () => {
  it('testTimeoutCancelsTheEngineAndReportsTimedOut', async () => {
    const env = setup();
    env.fake.hang();
    const result = await env.agents.run(
      env.completion('hello', 'rewrite', { limits: { timeoutMs: 50 } }),
    );

    expect(result.status).toBe('timed_out');
    expect(env.fake.cancelled).toBe(true);
    expect(env.fake.cancelCount).toBe(1);
    expect(result.error).toContain('did not finish');
    expect((await env.onlyRecord()).status).toBe('timed_out');
  });

  it('testCancellingTheTokenCancelsTheJob', async () => {
    const env = setup();
    env.fake.hang();
    const source = new CancellationTokenSource();
    setTimeout(() => source.cancel(), 30);
    const result = await env.agents.run(env.completion(), { ...NO_OPERATION, token: source.token });
    expect(result.status).toBe('cancelled');
    expect(result.error).toBe('The agent job was cancelled.');
    expect(env.fake.cancelled).toBe(true);
    expect((await env.onlyRecord()).status).toBe('cancelled');
  });

  it('a token that is cancelled before the call cancels at once', async () => {
    const env = setup();
    env.fake.hang();
    const source = new CancellationTokenSource();
    source.cancel();
    const result = await env.agents.run(env.completion(), { ...NO_OPERATION, token: source.token });
    expect(result.status).toBe('cancelled');
  });

  it('testAJobThatFinishesInTimeIsNotTimedOut', async () => {
    const env = setup();
    const result = await env.agents.run(
      env.completion('hello', 'rewrite', { limits: { timeoutMs: 10_000 } }),
    );
    expect(result.status).toBe('succeeded');
    expect(env.fake.cancelled).toBe(false);
  });

  it('a job that succeeds while the cancel is requested keeps succeeded', async () => {
    const env = setup();
    env.fake.behavior = (_job, handle) => {
      handle.onCancel(() => handle.complete({ status: 'succeeded', text: 'done anyway' }));
    };
    const result = await env.agents.run(
      env.completion('hello', 'rewrite', { limits: { timeoutMs: 20 } }),
    );
    expect(result.status).toBe('succeeded');
    expect(result.text).toBe('done anyway');
  });
});

describe('AgentService records (AGT-06)', () => {
  it('testRecordHoldsTheJobFactsAndNotThePromptOrSecrets', async () => {
    const secrets = ['sk-secret-key-123'];
    const env = setup();
    // the service reads the key from the config chain: the user's file
    env.platform.fs.setFile(
      '/home/tester/.acadus/acadus.conf',
      `acadus.agents.default-engine = "fake"\nacadus.ai.http.api-key = "${secrets[0]}"\n`,
    );
    env.fake.behavior = (_job, handle) =>
      handle.complete({
        status: 'failed',
        text: '',
        error: '401 for key sk-secret-key-123',
        usage: { inputTokens: 10, outputTokens: 20, costUsd: 0.5, turns: 2 },
      });
    await env.setRows({ rewrite: { model: 'm-1' } });
    const job = env.completion('The manuscript says accuracy is 92%', 'rewrite', {
      systemPrompt: 'SYSTEM TEXT',
      promptTemplate: { id: 'rewrite.system', version: 1 },
      workspace: '/tmp/ws',
      mcp: [
        {
          type: 'stdio',
          name: 'kb',
          command: 'acadus-kb',
          args: [],
          env: { TOKEN: 'env-secret-999' },
        },
      ],
      env: { ACADUS_MCP_TOKEN: 'env-token-777' },
    });

    await env.agents.run(job);

    const names = await env.records();
    expect(names).toEqual([`${job.id}.json`]);
    const text = await env.platform.fs.readText(`${env.recordsDir}/${job.id}.json`);
    expect(text).not.toContain('sk-secret-key-123');
    expect(text).not.toContain('accuracy is 92%');
    expect(text).not.toContain('SYSTEM TEXT');
    expect(text).not.toContain('env-secret-999');
    expect(text).not.toContain('env-token-777');
    const record = JSON.parse(text) as AgentJobRecord;
    expect(record).toMatchObject({
      schema: 'acadus-agent-job/1',
      role: 'rewrite',
      kind: 'completion',
      engine: 'fake',
      model: 'm-1',
      promptTemplateId: 'rewrite.system',
      promptTemplateVersion: 1,
      permissionProfile: 'read-only',
      workspace: '/tmp/ws',
      mcpServers: ['kb'],
      status: 'failed',
      inputTokens: 10,
      outputTokens: 20,
      costUsd: 0.5,
      turns: 2,
      error: '401 for key ***',
    });
    expect(record.durationMs).toBeGreaterThanOrEqual(0);
    expect(text.endsWith('}\n')).toBe(true);
  });

  it('no temporary file remains next to the record', async () => {
    const env = setup();
    await env.agents.run(env.completion());
    const names = await env.records();
    expect(names).toHaveLength(1);
    expect(names.some((name) => name.endsWith('.tmp'))).toBe(false);
  });

  it('testUnwritableRecordDirectoryDoesNotFailTheJob', async () => {
    const env = setup();
    env.platform.fs.failNext('rename');
    const result = await env.agents.run(env.completion());
    expect(result.status).toBe('succeeded');
    expect(
      env.platform.log.entries.some((entry) => /Could not write the record/.test(entry.message)),
    ).toBe(true);
  });

  it('a blocked records folder (a file in the way) does not fail the job', async () => {
    const env = setup({ files: { '/project/.acadus': 'a file, not a folder' } });
    const result = await env.agents.run(env.completion());
    expect(result.status).toBe('succeeded');
  });

  it('testEachJobGetsItsOwnRecord', async () => {
    const env = setup();
    await env.agents.run(env.completion());
    await env.agents.run(env.completion());
    expect(await env.records()).toHaveLength(2);
  });

  it('the permission profile and changed files are recorded for an agentic job', async () => {
    const env = setup();
    env.fake.behavior = (_job, handle) =>
      handle.complete({
        status: 'succeeded',
        text: 'x',
        changedFiles: ['a.py', 'b/c.py'],
        transcript: 'session-1',
      });
    await env.agents.run(
      env.agentic('do it', 'implement', {
        permissions: { profile: 'edit-and-run', allowedTools: [], deniedTools: [] },
      }),
    );
    const record = await env.onlyRecord();
    expect(record.permissionProfile).toBe('edit-and-run');
    expect(record.kind).toBe('agentic');
    expect(record.changedFiles).toEqual(['a.py', 'b/c.py']);
    expect(record.transcript).toBe('session-1');
  });

  it('records the timestamps in the form of java.time.Instant', async () => {
    const env = setup();
    await env.agents.run(env.completion());
    const record = await env.onlyRecord();
    expect(record.startedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/);
    expect(record.finishedAt >= record.startedAt).toBe(true);
  });
});

describe('the rewrite role maps from the old backend settings', () => {
  const settingsOf = (env: ReturnType<typeof setup>): Settings => env.platform.settings;

  it('testRewriteRoleFollowsTheOldClaudeCliBackendAndModel', async () => {
    const env = setup({ defaultEngine: 'something-else' });
    await settingsOf(env).update('acadus.ai.backend', 'claude-cli', 'user');
    await settingsOf(env).update('acadus.ai.claudeCli.model', 'claude-opus-legacy', 'user');
    expect(await env.agents.resolve(AgentRole.REWRITE)).toEqual({
      role: 'rewrite',
      engineId: 'claude-cli',
      model: 'claude-opus-legacy',
    });
  });

  it('testOtherRolesDoNotInheritTheLegacyRewriteChoice', async () => {
    const env = setup();
    await settingsOf(env).update('acadus.ai.backend', 'claude-cli', 'user');
    await settingsOf(env).update('acadus.ai.claudeCli.model', 'claude-opus-legacy', 'user');
    expect(await env.agents.resolve(AgentRole.PLAN)).toEqual({
      role: 'plan',
      engineId: 'fake',
      model: null,
    });
  });

  it('testRewriteRoleRowBeatsTheLegacyChoice', async () => {
    const env = setup();
    await settingsOf(env).update('acadus.ai.backend', 'claude-cli', 'user');
    await settingsOf(env).update('acadus.ai.claudeCli.model', 'claude-opus-legacy', 'user');
    await env.setRows({ rewrite: { engine: 'fake', model: 'row-model' } });
    expect(await env.agents.resolve(AgentRole.REWRITE)).toEqual({
      role: 'rewrite',
      engineId: 'fake',
      model: 'row-model',
    });
  });

  it('testLegacyModelDoesNotLeakToAnotherEngine', async () => {
    const env = setup();
    await settingsOf(env).update('acadus.ai.backend', 'claude-cli', 'user');
    await settingsOf(env).update('acadus.ai.claudeCli.model', 'claude-opus-legacy', 'user');
    await env.setRows({ rewrite: { engine: 'fake' } });
    expect((await env.agents.resolve(AgentRole.REWRITE)).model).toBeNull();
  });

  it('testHttpBackendMapsToTheOpenAiCompatibleEngine', async () => {
    const env = setup();
    await settingsOf(env).update('acadus.ai.backend', 'http', 'user');
    expect((await env.agents.resolve(AgentRole.REWRITE)).engineId).toBe('openai-compatible');
  });

  it('testNoRewriteBackendFallsBackToTheDefaultEngine', async () => {
    const env = setup();
    await settingsOf(env).update('acadus.ai.backend', 'none', 'user');
    expect((await env.agents.resolve(AgentRole.REWRITE)).engineId).toBe('fake');
  });

  it('RWR-01: a provider in a conf file wins over the backend setting', async () => {
    const env = setup({ defaultEngine: null });
    env.platform.fs.setFile(
      '/home/tester/.acadus/acadus.conf',
      'acadus.ai.provider = "claude-cli"\n',
    );
    await settingsOf(env).update('acadus.ai.backend', 'http', 'user');
    expect((await env.agents.resolve(AgentRole.REWRITE)).engineId).toBe('claude-cli');
  });

  it('RWR-01: the bundled provider default http never counts as an explicit choice', async () => {
    const env = setup({ defaultEngine: null });
    await settingsOf(env).update('acadus.ai.backend', 'claude-cli', 'user');
    expect((await env.agents.resolve(AgentRole.REWRITE)).engineId).toBe('claude-cli');
  });
});

describe('registry', () => {
  it('AGT-14: check of an unknown engine is unavailable with the unknownEngine text', async () => {
    const env = setup();
    const status = await env.registry.check('nope');
    expect(status.available).toBe(false);
    expect(status.reason).toBe(
      'No agent engine called "nope" is installed. Installed engines: fake.',
    );
    expect(status.detail).toBe(status.reason);
  });

  it('check passes the executable override to the engine', async () => {
    const env = setup();
    await env.registry.check('fake', '/opt/x');
    await env.registry.check('fake');
    expect(env.fake.checks).toEqual(['/opt/x', undefined]);
  });

  it('a second engine with the same id is refused, and the registration handle removes an engine', () => {
    const env = setup();
    expect(() => env.registry.register(new FakeAgentEngine('fake'))).toThrow(/already registered/);
    const extra = new FakeAgentEngine('extra');
    const handle = env.registry.register(extra);
    expect(env.registry.ids()).toEqual(['fake', 'extra']);
    handle.dispose();
    expect(env.registry.ids()).toEqual(['fake']);
    expect(env.registry.find('extra')).toBeUndefined();
  });

  it('the same registry is shared by service and callers', () => {
    const env = setup();
    expect(env.workspace.get(AgentEngineRegistryKey)).toBe(env.registry);
  });
});
