import { mkdir, realpath } from 'node:fs/promises';
import { describe, expect, it, vi } from 'vitest';
import { CancellationTokenSource, type AgentEvent, type AgentJob } from '../../../src';
import { CodexCliEngine } from '../../../src/agents/codexcli/CodexCliEngine';
import { useTempProjects } from '../../../src/testing/vitest';
import { LOAD_SAFE, processAlive, readPid, sleepingBody, waitUntil } from '../claudecli/harness';
import {
  codexWorkspace,
  completionJob,
  event,
  fakeCodex,
  jsonl,
  message,
  turnCompleted,
} from './harness';

/**
 * The codex-cli engine against a stand-in `codex` script, so the whole path (process, stdin, JSONL events,
 * usage, failures, timeout, cancellation) runs without a real Codex or any usage. Port of CodexCliEngineTest.
 */
const projects = useTempProjects();

// Process tests start real child processes. On a loaded machine a process can take many seconds to start or
// to die, so no test here has a wall-clock bound, and each has a per-test limit far above any engine timeout.
vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 });

const ROLES = {
  rewrite: 'codex-cli',
  plan: 'codex-cli',
  implement: 'codex-cli',
} as const;
const SETTINGS_HINT = 'acadus.agents.roles';

async function setup() {
  const project = await projects.create();
  return { project, ...(await codexWorkspace(project, ROLES)) };
}

const happyEvents = [
  { type: 'thread.started', thread_id: 't1' },
  { type: 'turn.started' },
  {
    type: 'item.started',
    item: { id: 'i1', type: 'command_execution', command: 'ls', status: 'in_progress' },
  },
  {
    type: 'item.completed',
    item: { id: 'i1', type: 'command_execution', command: 'ls', status: 'completed' },
  },
  {
    type: 'item.completed',
    item: {
      id: 'i2',
      type: 'file_change',
      changes: [{ path: 'main.tex', kind: 'update' }],
      status: 'completed',
    },
  },
  {
    type: 'item.completed',
    item: { id: 'i3', type: 'mcp_tool_call', server: 'kb', tool: 'search', status: 'completed' },
  },
  message('Done.', 'i4'),
  turnCompleted({
    input_tokens: 100,
    cached_input_tokens: 40,
    output_tokens: 9,
    reasoning_output_tokens: 2,
  }),
];

describe('CodexCliEngineTest', () => {
  it('testTheEngineIsRegisteredWithItsCapabilities', async () => {
    const { workspace } = await setup();
    const engine = new CodexCliEngine(workspace, LOAD_SAFE);
    expect(engine.id).toBe('codex-cli');
    expect([...engine.capabilities].sort()).toEqual(['agentic', 'completion', 'mcp', 'streaming']);
  });

  it('testSuccessReturnsLastMessageUsageFilesAndEvents', async () => {
    const { project, workspace } = await setup();
    const exe = await fakeCodex(project, { stdout: jsonl(...happyEvents) });
    const dir = project.resolve('ws');
    await mkdir(dir);
    const handle = new CodexCliEngine(workspace, LOAD_SAFE).submit(
      { role: 'implement', kind: 'agentic', prompt: 'p', executable: exe.path, workspace: dir },
      null,
    );
    const result = await handle.wait({ timeoutMs: 120_000 });
    const events: AgentEvent[] = [];
    handle.addListener((e) => events.push(e));

    expect(result.error).toBeUndefined();
    expect(result.status).toBe('succeeded');
    expect(result.text).toBe('Done.');
    expect(result.usage).toEqual({ inputTokens: 60, outputTokens: 9, cacheReadTokens: 40 });
    expect(result.changedFiles).toEqual(['main.tex']);
    expect(events.filter((e) => e.type === 'tool-call' && e.tool === 'shell')).toHaveLength(1);
    expect(events).toContainEqual({ type: 'tool-call', tool: 'kb.search', detail: '' });
    expect(events).toContainEqual({ type: 'file-change', path: 'main.tex' });
    expect(events).toContainEqual({ type: 'text', text: 'Done.' });
    expect(events.some((e) => e.type === 'usage')).toBe(true);
  });

  it('turns an absolute changed path into a path relative to the workspace', async () => {
    const { project, workspace } = await setup();
    const dir = await realpath(project.dir);
    const absolute = `${dir}/ws/sub/main.tex`;
    const exe = await fakeCodex(project, {
      stdout: jsonl(
        {
          type: 'item.completed',
          item: {
            id: 'f',
            type: 'file_change',
            changes: [{ path: absolute }, { path: absolute }, { path: '/elsewhere/x' }],
          },
        },
        message('ok'),
        turnCompleted(),
      ),
    });
    const ws = `${dir}/ws`;
    await mkdir(`${ws}/sub`, { recursive: true });
    const result = await new CodexCliEngine(workspace, LOAD_SAFE)
      .submit(
        { role: 'implement', kind: 'agentic', prompt: 'p', executable: exe.path, workspace: ws },
        null,
      )
      .wait({ timeoutMs: 120_000 });
    expect(result.changedFiles).toEqual(['sub/main.tex', '/elsewhere/x']);
  });

  it('testThePromptArrivesOnStdinAndTheFlagsOnTheCommandLine', async () => {
    const { project, agents } = await setup();
    const exe = await fakeCodex(project, {
      stdout: jsonl(message('ok'), turnCompleted({ input_tokens: 1, output_tokens: 1 })),
    });
    const result = await agents.run(completionJob(exe.path, { model: 'm1' }));
    expect(result.error).toBeUndefined();
    expect(result.status).toBe('succeeded');
    const [call] = await exe.invocations();
    expect(call?.stdin).toBe('SYS\n\nhi');
    const line = (call?.args ?? []).join(' ');
    expect(line).toMatch(
      /^exec --json --ephemeral --skip-git-repo-check --color never --sandbox read-only -C /,
    );
    expect(line).toContain('--model m1');
    expect(line.endsWith(' -')).toBe(true);
    expect(call?.args).not.toContain('hi');
  });

  it('testACompletionJobRunsInAnEmptyScratchDirectoryThatIsRemoved', async () => {
    const { project, agents, scratchDirs } = await setup();
    const exe = await fakeCodex(project, { stdout: jsonl(message('ok'), turnCompleted()) });
    expect((await agents.run(completionJob(exe.path))).status).toBe('succeeded');
    const [call] = await exe.invocations();
    expect(call?.cwd.split('/').pop()).toMatch(/^acadus-codex-/);
    expect(await scratchDirs()).toEqual([]);
  });

  it('removes the scratch directory after a failure and after a cancel too', async () => {
    const { project, agents, scratchDirs } = await setup();
    const failing = await fakeCodex(project, { stderr: 'no\n', exitCode: 2 });
    await agents.run(completionJob(failing.path));
    expect(await scratchDirs()).toEqual([]);

    const pidFile = project.resolve('pid.txt');
    const sleeping = await fakeCodex(project, { body: sleepingBody(pidFile) });
    const source = new CancellationTokenSource();
    const running = agents.run(completionJob(sleeping.path), {
      token: source.token,
      progress: { report() {} },
    });
    await readPid(pidFile);
    source.cancel();
    expect((await running).status).toBe('cancelled');
    expect(await scratchDirs()).toEqual([]);
  });

  it('testAnAgenticJobRunsInItsWorkspace', async () => {
    const { project, agents } = await setup();
    const exe = await fakeCodex(project, { stdout: jsonl(message('ok'), turnCompleted()) });
    const dir = project.resolve('work space ü 🧪');
    await mkdir(dir);
    const job: AgentJob = {
      role: 'implement',
      kind: 'agentic',
      prompt: 'p',
      executable: exe.path,
      workspace: dir,
    };
    expect((await agents.run(job)).status).toBe('succeeded');
    const [call] = await exe.invocations();
    expect(await realpath(call?.cwd ?? '')).toBe(await realpath(dir));
    expect(call?.args[call.args.indexOf('-C') + 1]).toBe(dir);
  });

  it('an agentic job without a workspace runs in a scratch directory', async () => {
    const { project, workspace, scratchDirs } = await setup();
    const exe = await fakeCodex(project, { stdout: jsonl(message('ok'), turnCompleted()) });
    const result = await new CodexCliEngine(workspace, LOAD_SAFE)
      .submit({ role: 'implement', kind: 'agentic', prompt: 'p', executable: exe.path }, null)
      .wait({ timeoutMs: 120_000 });
    expect(result.status).toBe('succeeded');
    expect(await scratchDirs()).toEqual([]);
  });

  it('testSchemaJobGetsTheInstructionAndTheLayerParsesTheReply', async () => {
    const { project, agents } = await setup();
    const exe = await fakeCodex(project, { stdout: jsonl(message('{"a": 4}'), turnCompleted()) });
    const job = completionJob(exe.path, {
      output: { type: 'json-schema', schema: '{"type":"object","required":["a"]}' },
    });
    const result = await agents.run(job);
    const [call] = await exe.invocations();
    expect(call?.stdin).toContain('satisfies this JSON Schema');
    expect(result.error).toBeUndefined();
    expect(result.status).toBe('succeeded');
    expect(result.parsed).toEqual({ a: 4 });
  });

  it('testLinesThatAreNotJsonAndEventsSplitAcrossReadsAreHandled', async () => {
    const { project, workspace } = await setup();
    const part1 = '{"type":"item.completed","item":{"id":"a","type":"agent_';
    const part2 = 'message","text":"split ok"}}\n';
    const exe = await fakeCodex(project, {
      body: `
process.stdout.write('WARNING: something on stdout\\n');
process.stdout.write(${JSON.stringify(part1)});
setTimeout(() => {
  process.stdout.write(${JSON.stringify(part2)});
  process.stdout.write('{"type":"turn.completed","usage":{"input_tokens":2,"output_tokens":3}}');
  process.exit(0);
}, 100);
`,
    });
    const result = await new CodexCliEngine(workspace, LOAD_SAFE)
      .submit(completionJob(exe.path), null)
      .wait({ timeoutMs: 120_000 });
    expect(result.error).toBeUndefined();
    expect(result.status).toBe('succeeded');
    expect(result.text).toBe('split ok');
    expect(result.usage?.outputTokens).toBe(3);
  });

  it('handles CRLF line endings and unicode text in events', async () => {
    const { project, workspace } = await setup();
    const exe = await fakeCodex(project, {
      stdout: [event(message('Größe 项目 🧪')), event(turnCompleted())].join('\r\n') + '\r\n',
    });
    const result = await new CodexCliEngine(workspace, LOAD_SAFE)
      .submit(completionJob(exe.path), null)
      .wait({ timeoutMs: 120_000 });
    expect(result.text).toBe('Größe 项目 🧪');
  });

  it('keeps the last agent message as the answer', async () => {
    const { project, workspace } = await setup();
    const exe = await fakeCodex(project, {
      stdout: jsonl(message('first', 'a'), message('second', 'b'), turnCompleted()),
    });
    const result = await new CodexCliEngine(workspace, LOAD_SAFE)
      .submit(completionJob(exe.path), null)
      .wait({ timeoutMs: 120_000 });
    expect(result.text).toBe('second');
  });

  it('counts the usage of every turn and never reports a negative input', async () => {
    const { project, workspace } = await setup();
    const exe = await fakeCodex(project, {
      stdout: jsonl(
        message('ok'),
        turnCompleted({ input_tokens: 10, cached_input_tokens: 4, output_tokens: 1 }),
        turnCompleted({ input_tokens: 3, cached_input_tokens: 9, output_tokens: 2 }),
      ),
    });
    const result = await new CodexCliEngine(workspace, LOAD_SAFE)
      .submit(completionJob(exe.path), null)
      .wait({ timeoutMs: 120_000 });
    expect(result.usage).toEqual({ inputTokens: 6, outputTokens: 3, cacheReadTokens: 13 });
  });

  it('testTurnFailedReportsTheUnwrappedApiError', async () => {
    const { project, agents } = await setup();
    const inner = JSON.stringify({ error: { code: 'rate_limit', message: 'slow down' } });
    const exe = await fakeCodex(project, {
      stdout: jsonl({ type: 'turn.failed', error: { message: inner } }),
      exitCode: 1,
    });
    const result = await agents.run(completionJob(exe.path));
    expect(result.status).toBe('failed');
    expect(result.error).toContain('rate_limit: slow down');
    expect(result.error).toContain('exit 1');
    expect(result.engineUnavailable ?? false).toBe(false);
  });

  it('a later turn.completed clears an earlier failure', async () => {
    const { project, workspace } = await setup();
    const exe = await fakeCodex(project, {
      stdout: jsonl({ type: 'error', message: 'retrying' }, message('fine'), turnCompleted()),
    });
    const result = await new CodexCliEngine(workspace, LOAD_SAFE)
      .submit(completionJob(exe.path), null)
      .wait({ timeoutMs: 120_000 });
    expect(result.status).toBe('succeeded');
  });

  it('testALoginProblemIsEngineUnavailable', async () => {
    const { project, agents } = await setup();
    const exe = await fakeCodex(project, {
      stdout: jsonl({ type: 'error', message: '401 Unauthorized: not logged in' }),
      exitCode: 1,
    });
    const result = await agents.run(completionJob(exe.path));
    expect(result.status).toBe('failed');
    expect(result.engineUnavailable).toBe(true);
    expect(result.error).toContain('codex-cli');
    expect(result.error).toContain(SETTINGS_HINT);
  });

  it('testNonZeroExitWithoutEventsFailsWithStderr', async () => {
    const { project, agents } = await setup();
    const exe = await fakeCodex(project, { stderr: 'it broke\n', exitCode: 3 });
    const result = await agents.run(completionJob(exe.path));
    expect(result.status).toBe('failed');
    expect(result.error).toContain('exit 3');
    expect(result.error).toContain('it broke');
  });

  it('testExitZeroWithoutAnyReplyIsAFailure', async () => {
    const { project, agents } = await setup();
    const exe = await fakeCodex(project, {
      stdout: jsonl({ type: 'thread.started', thread_id: 't' }),
    });
    const result = await agents.run(completionJob(exe.path));
    expect(result.status).toBe('failed');
    expect(result.error).toContain('no result');
  });

  it('a finished turn without any message is a failure', async () => {
    const { project, workspace } = await setup();
    const exe = await fakeCodex(project, { stdout: jsonl(turnCompleted()) });
    const result = await new CodexCliEngine(workspace, LOAD_SAFE)
      .submit(completionJob(exe.path), null)
      .wait({ timeoutMs: 120_000 });
    expect(result.error).toContain('codex finished without a reply');
  });

  it('testProgramThatCannotStartIsEngineUnavailableNamingTheEngine', async () => {
    const { agents, scratchDirs } = await setup();
    const result = await agents.run(completionJob('/nonexistent/acadus-test/codex'));
    expect(result.status).toBe('failed');
    expect(result.engineUnavailable).toBe(true);
    expect(result.error).toContain('codex-cli');
    expect(await scratchDirs()).toEqual([]);
  });

  it('testProgramThatIgnoresItsInputStillEnds', async () => {
    // Writing a long prompt to a program that exited must not hang or throw.
    const { project, agents } = await setup();
    const exe = await fakeCodex(project, {
      body: `process.stdout.write(${JSON.stringify(jsonl(message('ok'), turnCompleted()))}); process.exit(0);`,
    });
    const result = await agents.run(completionJob(exe.path, { prompt: 'x'.repeat(2_000_000) }));
    expect(result.error).toBeUndefined();
    expect(result.status).toBe('succeeded');
  });

  it('delivers a large prompt whole on stdin', async () => {
    const { project, agents } = await setup();
    const exe = await fakeCodex(project, { stdout: jsonl(message('ok'), turnCompleted()) });
    const prompt = 'ü'.repeat(200_000);
    expect((await agents.run(completionJob(exe.path, { prompt }))).status).toBe('succeeded');
    const [call] = await exe.invocations();
    expect(call?.stdin).toBe(`SYS\n\n${prompt}`);
  });

  it('passes the job environment to the child', async () => {
    const { project, workspace } = await setup();
    const exe = await fakeCodex(project, {
      body: `process.stdout.write(${JSON.stringify(event(message('x')))}.replace('"x"', JSON.stringify(process.env.ACADUS_MCP_TOKEN ?? 'missing')) + '\\n' + ${JSON.stringify(event(turnCompleted()))} + '\\n'); process.exit(0);`,
    });
    const result = await new CodexCliEngine(workspace, LOAD_SAFE)
      .submit(completionJob(exe.path, { env: { ACADUS_MCP_TOKEN: 'tok-from-job' } }), null)
      .wait({ timeoutMs: 120_000 });
    expect(result.text).toBe('tok-from-job');
  });

  it('testTimeoutKillsTheProcess', async () => {
    const { project, workspace } = await setup();
    const pidFile = project.resolve('pid.txt');
    const exe = await fakeCodex(project, { body: sleepingBody(pidFile) });
    const handle = new CodexCliEngine(workspace, LOAD_SAFE).submit(completionJob(exe.path), null);
    // Start the clock only once the stand-in is running and has left a child behind, so a slow start under
    // load cannot turn the timeout into a cancel of a process that never ran.
    const pid = await readPid(pidFile);
    expect(processAlive(pid)).toBe(true);
    const result = await handle.wait({ timeoutMs: 1_000 });
    expect(result.status).toBe('timed_out');
    expect(result.error).toContain('within 1 seconds');
    await waitUntil(`process ${pid} to be killed`, () => !processAlive(pid));
  });

  it('testCancellingTheTokenKillsTheProcessTree', async () => {
    const { project, agents } = await setup();
    const pidFile = project.resolve('pid.txt');
    const exe = await fakeCodex(project, { body: sleepingBody(pidFile) });
    const source = new CancellationTokenSource();
    const running = agents.run(completionJob(exe.path), {
      token: source.token,
      progress: { report() {} },
    });
    const pid = await readPid(pidFile);
    source.cancel();
    expect((await running).status).toBe('cancelled');
    await waitUntil(`process ${pid} to be killed`, () => !processAlive(pid));
  });

  it('a handle cancelled at once never leaves a process or a scratch directory behind', async () => {
    const { project, workspace, scratchDirs } = await setup();
    const exe = await fakeCodex(project, { body: sleepingBody(project.resolve('pid.txt')) });
    const handle = new CodexCliEngine(workspace, LOAD_SAFE).submit(completionJob(exe.path), null);
    handle.cancel();
    const result = await handle.wait({ timeoutMs: 120_000 });
    expect(result.status).toBe('cancelled');
    await waitUntil('the scratch directory to go', async () => (await scratchDirs()).length === 0);
  });

  // --- refusals -------------------------------------------------------------------------------

  it('testDeniedToolsAreRefusedWhenTheSandboxIsTheOnlyLimit', async () => {
    const { project, agents } = await setup();
    const exe = await fakeCodex(project, { stdout: 'should not run\n', exitCode: 9 });
    const job: AgentJob = {
      role: 'implement',
      kind: 'agentic',
      prompt: 'p',
      executable: exe.path,
      permissions: {
        profile: 'edit-workspace',
        allowedTools: [],
        deniedTools: ['Bash(git push *)'],
      },
    };
    const result = await agents.run(job);
    expect(result.status).toBe('failed');
    expect(result.error).toContain('cannot deny tools by name');
    expect(await exe.invocations()).toEqual([]);
  });

  it('testDeniedToolsUnderReadOnlyRunBecauseTheSandboxAlreadyForbidsThem', async () => {
    const { project, agents } = await setup();
    const exe = await fakeCodex(project, { stdout: jsonl(message('ok'), turnCompleted()) });
    const dir = project.resolve('ws');
    await mkdir(dir);
    const job: AgentJob = {
      role: 'implement',
      kind: 'agentic',
      prompt: 'p',
      executable: exe.path,
      workspace: dir,
      permissions: { profile: 'read-only', allowedTools: [], deniedTools: ['Bash'] },
    };
    expect((await agents.run(job)).status).toBe('succeeded');
  });

  it('testASkillsJobIsRefusedByTheLayerNamingTheMissingCapability', async () => {
    const { agents } = await setup();
    const result = await agents.run({
      role: 'plan',
      kind: 'agentic',
      prompt: 'do it',
      needs: ['claude_code_skills'],
    });
    expect(result.status).toBe('failed');
    expect(result.error).toContain('codex-cli');
    expect(result.error).toContain('claude code skills');
  });

  it('testMcpServerNamesCodexCannotUseAreRefused', async () => {
    const { project, agents } = await setup();
    const exe = await fakeCodex(project, { exitCode: 9 });
    const result = await agents.run({
      role: 'implement',
      kind: 'agentic',
      prompt: 'p',
      executable: exe.path,
      mcp: [{ type: 'http', name: 'bad name.x', url: 'http://localhost/mcp' }],
    });
    expect(result.status).toBe('failed');
    expect(result.error).toContain('MCP server names');
    expect(await exe.invocations()).toEqual([]);
  });

  // --- check ----------------------------------------------------------------------------------

  it('testCheckReportsMissingProgram', async () => {
    const { workspace } = await setup();
    const status = await new CodexCliEngine(workspace, LOAD_SAFE).check(
      '/nonexistent/acadus-test/codex',
    );
    expect(status.available).toBe(false);
    expect(status.detail).toContain('not found');
  });

  const loginBody = (version: string, branch: string) =>
    `if (args[0] === '--version') { process.stdout.write(${JSON.stringify(version + '\n')}); process.exit(0); } ${branch}`;

  it('testCheckPassesWhenVersionAndLoginWork', async () => {
    const { project, workspace } = await setup();
    const exe = await fakeCodex(project, {
      stdout: 'Logged in using ChatGPT\n',
      body: loginBody('codex-cli 0.157.1', ''),
    });
    const status = await new CodexCliEngine(workspace, LOAD_SAFE).check(exe.path);
    expect(status.available).toBe(true);
    expect(status.version).toBe('codex-cli 0.157.1');
    expect(status.detail).toBe('codex-cli 0.157.1, logged in using ChatGPT');
    expect(status.reason ?? null).toBeNull();
    const calls = await exe.invocations();
    expect(calls.map((c) => c.args)).toEqual([['--version'], ['login', 'status']]);
  });

  it('check says logged in when the login command prints nothing', async () => {
    const { project, workspace } = await setup();
    const exe = await fakeCodex(project, { body: loginBody('codex-cli 1', '') });
    const status = await new CodexCliEngine(workspace, LOAD_SAFE).check(exe.path);
    expect(status.detail).toBe('codex-cli 1, logged in');
  });

  it('testCheckReportsNotLoggedIn', async () => {
    const { project, workspace } = await setup();
    const exe = await fakeCodex(project, {
      stdout: 'Not logged in\n',
      exitCode: 1,
      body: loginBody('codex-cli 0.157.1', ''),
    });
    const status = await new CodexCliEngine(workspace, LOAD_SAFE).check(exe.path);
    expect(status.available).toBe(false);
    expect(status.detail).toContain('not logged in');
    expect(status.detail).toContain('codex login');
  });

  it('testCheckToleratesAReleaseWithoutLoginStatus', async () => {
    const { project, workspace } = await setup();
    const exe = await fakeCodex(project, {
      stderr: "error: unrecognized subcommand 'status'\n",
      exitCode: 2,
      body: loginBody('codex-cli 0.1.0', ''),
    });
    const status = await new CodexCliEngine(workspace, LOAD_SAFE).check(exe.path);
    expect(status.available).toBe(true);
    expect(status.detail).toContain('login not checked');
  });

  it('check reports a login command that times out', async () => {
    const { project, workspace } = await setup();
    const exe = await fakeCodex(project, { delayMs: 30_000, body: loginBody('codex-cli 2', '') });
    const status = await new CodexCliEngine(workspace, {
      ...LOAD_SAFE,
      loginTimeoutMs: 1_000,
    }).check(exe.path);
    expect(status.available).toBe(false);
    expect(status.detail).toBe('codex-cli 2, but `codex login status` timed out after 1s');
  });

  it('check uses the configured executable when none is passed', async () => {
    const { project, workspace, platform } = await setup();
    const exe = await fakeCodex(project, { stdout: 'ok\n', body: loginBody('codex-cli 5', '') });
    await platform.settings.update('acadus.agents.codex.executablePath', exe.path, 'user');
    const status = await new CodexCliEngine(workspace, LOAD_SAFE).check();
    expect(status.available).toBe(true);
    expect(status.version).toBe('codex-cli 5');
  });
});
