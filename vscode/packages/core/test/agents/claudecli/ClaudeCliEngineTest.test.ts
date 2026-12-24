import { readFile, readdir } from 'node:fs/promises';
import { describe, expect, it, vi } from 'vitest';
import type { AgentEvent } from '../../../src';
import { useTempProjects } from '../../../src/testing/vitest';
import { ClaudeCliEngine } from '../../../src/agents/claudecli/ClaudeCliEngine';
import {
  claudeWorkspace,
  completionJob,
  fakeClaude,
  LOAD_SAFE,
  processAlive,
  readPid,
  sleepingBody,
  versionThenProbe,
  waitUntil,
} from './harness';
import { CancellationTokenSource } from '../../../src';

/**
 * The claude-cli engine against a stand-in `claude` script, so the whole path (process, envelope
 * parsing, usage, failures, timeout, cancellation) runs without a real Claude Code or any usage.
 * Port of ClaudeCliEngineTest.
 */
const projects = useTempProjects();

// Process tests start real child processes. On a loaded machine a process can take many seconds to start or
// to die, so no test here has a wall-clock bound, and each has a per-test limit far above any engine timeout.
vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 });

const SETTINGS_HINT = 'acadus.agents.roles';

async function setup(
  rows = { rewrite: 'claude-cli', 'template-migration': 'claude-cli' } as const,
) {
  const project = await projects.create();
  return { project, ...claudeWorkspace(project, rows) };
}

describe('ClaudeCliEngineTest', () => {
  it('testTheEngineIsRegisteredWithClaudeCodeSkills', async () => {
    const { workspace, engines } = await setup();
    const engine = new ClaudeCliEngine(workspace, LOAD_SAFE);
    expect(engine.id).toBe('claude-cli');
    for (const capability of ['claude_code_skills', 'agentic', 'completion', 'mcp'] as const) {
      expect(engine.capabilities.has(capability)).toBe(true);
    }
    expect(engine.capabilities.has('streaming')).toBe(false);
    expect(engines).toHaveLength(0);
  });

  it('testSuccessReturnsTextAndUsageAndEmitsEvents', async () => {
    const { project, workspace } = await setup();
    const exe = await fakeClaude(project, {
      stdout:
        '{"is_error":false,"result":"Rewritten.","total_cost_usd":0.02,"num_turns":1,"usage":{"input_tokens":7,"output_tokens":9,"cache_read_input_tokens":500,"cache_creation_input_tokens":60}}\n',
    });
    const engine = new ClaudeCliEngine(workspace, LOAD_SAFE);
    const handle = engine.submit(completionJob(exe.path), null);
    const result = await handle.wait({ timeoutMs: 120_000 });
    const events: AgentEvent[] = [];
    handle.addListener((event) => events.push(event));

    expect(result.error).toBeUndefined();
    expect(result.status).toBe('succeeded');
    expect(result.text).toBe('Rewritten.');
    expect(result.usage).toEqual({
      inputTokens: 7,
      outputTokens: 9,
      cacheReadTokens: 500,
      cacheCreationTokens: 60,
      costUsd: 0.02,
      turns: 1,
    });
    expect(events).toContainEqual({ type: 'text', text: 'Rewritten.' });
    expect(events.some((event) => event.type === 'usage')).toBe(true);
  });

  it('takes the answer to a schema from structured_output', async () => {
    const { project, workspace } = await setup();
    const exe = await fakeClaude(project, {
      stdout: '{"is_error":false,"result":"done","structured_output":{"findings":[]}}\n',
    });
    const result = await new ClaudeCliEngine(workspace, LOAD_SAFE)
      .submit(completionJob(exe.path), null)
      .wait({ timeoutMs: 120_000 });
    expect(result.text).toBe('{"findings":[]}');
  });

  it('runs without the lean flags on a Claude Code that does not know them, and remembers it', async () => {
    const { project, workspace } = await setup();
    const exe = await fakeClaude(project, {
      stdout: '{"result":"ok"}\n',
      body: `if (args.includes('--safe-mode') || args.includes('--bare')) { process.stderr.write("error: unknown option '--safe-mode'"); process.exit(1); } `,
    });
    const engine = new ClaudeCliEngine(workspace, LOAD_SAFE);
    const job = completionJob(exe.path, { effort: 'low', prompt: '--effort' });
    // Two at once: the second starts before the first one is refused.
    const run = () => engine.submit(job, null).wait({ timeoutMs: 120_000 });
    const results = [...(await Promise.all([run(), run()])), await run()];
    expect(results.map((result) => result.status)).toEqual(Array(3).fill('succeeded'));
    const plain = (await exe.invocations()).filter(({ args }) => !args.includes('--safe-mode'));
    expect(plain).toHaveLength(3);
    const calls = [undefined, ...plain];
    expect(calls[1]?.args.slice(0, 2)).toEqual(['-p', '--effort']);
    expect(calls[1]?.args.filter((arg) => arg === '--effort')).toHaveLength(1);
  });

  it('puts the prompt, the flags and the job environment on the real command', async () => {
    const { project, workspace } = await setup();
    const exe = await fakeClaude(project, {
      stdout: '{"result":"ok"}\n',
      body: `process.stdout.write(''); `,
    });
    const engine = new ClaudeCliEngine(workspace, LOAD_SAFE);
    const prompt = 'Größe "x" 项目 🧪\nsecond line';
    const result = await engine
      .submit(
        completionJob(exe.path, {
          prompt,
          systemPrompt: 'SYS',
          model: 'opus',
          env: { ACADUS_MCP_TOKEN: 'tok-1' },
        }),
        null,
      )
      .wait({ timeoutMs: 120_000 });
    expect(result.status).toBe('succeeded');
    const [call] = await exe.invocations();
    expect(call?.args[1]).toBe(prompt);
    expect(call?.args).toContain('opus');
    expect(call?.args.join(' ')).not.toContain('tok-1');
  });

  it('runs an agentic job in its workspace folder, with spaces and unicode in the path', async () => {
    const { project, workspace } = await setup();
    const exe = await fakeClaude(project, { stdout: '{"result":"ok"}\n' });
    const dir = project.resolve('work space ü 🧪');
    const { mkdir } = await import('node:fs/promises');
    await mkdir(dir);
    const result = await new ClaudeCliEngine(workspace, LOAD_SAFE)
      .submit(
        { role: 'implement', kind: 'agentic', prompt: 'p', executable: exe.path, workspace: dir },
        null,
      )
      .wait({ timeoutMs: 120_000 });
    expect(result.status).toBe('succeeded');
    const [call] = await exe.invocations();
    const { realpath } = await import('node:fs/promises');
    expect(await realpath(call?.cwd ?? '')).toBe(await realpath(dir));
  });

  it('passes the job environment to the child, where ${NAME} header references are expanded', async () => {
    const { project, workspace } = await setup();
    const exe = await fakeClaude(project, {
      body: `process.stdout.write(JSON.stringify({ result: process.env.ACADUS_MCP_TOKEN ?? 'missing' }) + '\\n'); process.exit(0);`,
    });
    const result = await new ClaudeCliEngine(workspace, LOAD_SAFE)
      .submit(completionJob(exe.path, { env: { ACADUS_MCP_TOKEN: 'tok-from-job' } }), null)
      .wait({ timeoutMs: 120_000 });
    expect(result.text).toBe('tok-from-job');
  });

  it('testRunThroughTheServiceWritesARecordWithUsage', async () => {
    const { project, agents } = await setup();
    const exe = await fakeClaude(project, {
      stdout: '{"result":"ok","total_cost_usd":0.5,"usage":{"input_tokens":1,"output_tokens":2}}\n',
    });
    const result = await agents.run(completionJob(exe.path));
    expect(result.status).toBe('succeeded');
    const files = await readdir(project.resolve('.acadus', 'agent-jobs'));
    expect(files).toHaveLength(1);
    const record = await readFile(
      project.resolve('.acadus', 'agent-jobs', files[0] as string),
      'utf8',
    );
    expect(record).toContain('"engine": "claude-cli"');
    expect(record).toContain('"costUsd": 0.5');
  });

  it('testErrorEnvelopeIsAFailureWithTheModelsMessage', async () => {
    const { project, agents } = await setup();
    const exe = await fakeClaude(project, {
      stdout: '{"is_error":true,"result":"Not logged in"}\n',
      exitCode: 1,
    });
    const result = await agents.run(completionJob(exe.path));
    expect(result.status).toBe('failed');
    expect(result.error).toBe('Not logged in');
    expect(result.engineUnavailable ?? false).toBe(false);
  });

  it('an error envelope without text reports a generic message', async () => {
    const { project, workspace } = await setup();
    const exe = await fakeClaude(project, { stdout: '{"is_error":true}\n', exitCode: 1 });
    const result = await new ClaudeCliEngine(workspace, LOAD_SAFE)
      .submit(completionJob(exe.path), null)
      .wait({ timeoutMs: 120_000 });
    expect(result.error).toBe('claude CLI reported an error');
  });

  it('testNonZeroExitWithoutEnvelopeIsAFailureWithStderr', async () => {
    const { project, agents } = await setup();
    const exe = await fakeClaude(project, { stderr: 'it broke\n', exitCode: 3 });
    const result = await agents.run(completionJob(exe.path));
    expect(result.status).toBe('failed');
    expect(result.error).toContain('exited 3');
    expect(result.error).toContain('it broke');
  });

  it('testUnparseableOutputIsAFailure', async () => {
    const { project, agents } = await setup();
    const exe = await fakeClaude(project, { stdout: 'not json\n' });
    const result = await agents.run(completionJob(exe.path));
    expect(result.status).toBe('failed');
    expect(result.error).toContain('could not parse');
  });

  it('a JSON value that is not an envelope object is unparseable too', async () => {
    const { project, workspace } = await setup();
    const exe = await fakeClaude(project, { stdout: '[1,2]\n' });
    const result = await new ClaudeCliEngine(workspace, LOAD_SAFE)
      .submit(completionJob(exe.path), null)
      .wait({ timeoutMs: 120_000 });
    expect(result.error).toContain('could not parse');
  });

  it('testProgramThatCannotStartIsEngineUnavailableNamingTheEngine', async () => {
    const { agents } = await setup();
    const result = await agents.run(completionJob('/nonexistent/acadus-test/claude'));
    expect(result.status).toBe('failed');
    expect(result.engineUnavailable).toBe(true);
    expect(result.error).toContain('claude-cli');
    expect(result.error).toContain(SETTINGS_HINT);
  });

  it('a workspace folder that does not exist is also a start failure', async () => {
    const { project, workspace } = await setup();
    const exe = await fakeClaude(project, { stdout: '{"result":"ok"}\n' });
    const result = await new ClaudeCliEngine(workspace, LOAD_SAFE)
      .submit(
        {
          role: 'implement',
          kind: 'agentic',
          prompt: 'p',
          executable: exe.path,
          workspace: project.resolve('nope'),
        },
        null,
      )
      .wait({ timeoutMs: 120_000 });
    expect(result.status).toBe('failed');
    expect(result.engineUnavailable).toBe(true);
    expect(result.error).toContain('Claude Code invocation failed');
  });

  it('testTimeoutKillsTheProcess', async () => {
    const { project, workspace } = await setup();
    const pidFile = project.resolve('pid.txt');
    const exe = await fakeClaude(project, { body: sleepingBody(pidFile) });
    const handle = new ClaudeCliEngine(workspace, LOAD_SAFE).submit(completionJob(exe.path), null);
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
    const exe = await fakeClaude(project, { body: sleepingBody(pidFile) });
    const source = new CancellationTokenSource();
    const running = agents.run(completionJob(exe.path), {
      token: source.token,
      progress: { report() {} },
    });
    const pid = await readPid(pidFile);
    source.cancel();
    const result = await running;
    expect(result.status).toBe('cancelled');
    await waitUntil(`process ${pid} to be killed`, () => !processAlive(pid));
  });

  it('a handle cancelled before it is awaited ends as cancelled', async () => {
    const { project, workspace } = await setup();
    const pidFile = project.resolve('pid.txt');
    const exe = await fakeClaude(project, { body: sleepingBody(pidFile) });
    const handle = new ClaudeCliEngine(workspace, LOAD_SAFE).submit(completionJob(exe.path), null);
    handle.cancel();
    handle.cancel();
    const result = await handle.wait({ timeoutMs: 120_000 });
    expect(result.status).toBe('cancelled');
  });

  it('testCheckReportsMissingProgram', async () => {
    const { workspace } = await setup();
    const status = await new ClaudeCliEngine(workspace, LOAD_SAFE).check(
      '/nonexistent/acadus-test/claude',
    );
    expect(status.available).toBe(false);
    expect(status.detail).toContain('not found');
    expect(status.reason).toBe(status.detail);
  });

  it('testCheckPassesWithAWorkingProgram', async () => {
    const { project, workspace } = await setup();
    const exe = await fakeClaude(project, {
      stdout: '{"result":"OK"}\n',
      body: versionThenProbe('9.9.9 (Claude Code)'),
    });
    const status = await new ClaudeCliEngine(workspace, LOAD_SAFE).check(exe.path);
    expect(status.available).toBe(true);
    expect(status.version).toBe('9.9.9 (Claude Code)');
    expect(status.reason ?? null).toBeNull();
    expect(status.detail).toBe('9.9.9 (Claude Code), and a headless call succeeded');
  });

  it('testCheckReportsAProbeThatReturnsAnError', async () => {
    const { project, workspace } = await setup();
    const exe = await fakeClaude(project, {
      stdout: '{"is_error":true,"result":"Please log in"}\n',
      body: versionThenProbe('9.9.9'),
    });
    const status = await new ClaudeCliEngine(workspace, LOAD_SAFE).check(exe.path);
    expect(status.available).toBe(false);
    expect(status.detail).toContain('Please log in');
  });

  it('check reports a probe that exits with an error', async () => {
    const { project, workspace } = await setup();
    const exe = await fakeClaude(project, {
      stderr: 'boom\n',
      exitCode: 4,
      body: versionThenProbe('1.0'),
    });
    const status = await new ClaudeCliEngine(workspace, LOAD_SAFE).check(exe.path);
    expect(status.available).toBe(false);
    expect(status.detail).toContain('1.0, but a headless call failed (exit 4): boom');
  });

  it('check reports an unparseable probe answer', async () => {
    const { project, workspace } = await setup();
    const exe = await fakeClaude(project, { stdout: 'hello\n', body: versionThenProbe('1.0') });
    const status = await new ClaudeCliEngine(workspace, LOAD_SAFE).check(exe.path);
    expect(status.detail).toContain('1.0, but returned an unparseable response: hello');
  });

  it('check reports a probe that times out', async () => {
    const { project, workspace } = await setup();
    const exe = await fakeClaude(project, { delayMs: 30_000, body: versionThenProbe('1.0') });
    const status = await new ClaudeCliEngine(workspace, {
      ...LOAD_SAFE,
      probeTimeoutMs: 1_000,
    }).check(exe.path);
    expect(status.available).toBe(false);
    expect(status.detail).toBe('1.0, but a headless call timed out after 1s');
  });

  it('check treats a program that exits non-zero on --version as missing', async () => {
    const { project, workspace } = await setup();
    const exe = await fakeClaude(project, { exitCode: 2, stderr: 'bad\n' });
    const status = await new ClaudeCliEngine(workspace, LOAD_SAFE).check(exe.path);
    expect(status.available).toBe(false);
    expect(status.detail).toContain('not found');
  });

  it('check uses the configured executable when none is passed', async () => {
    const { project, workspace, platform } = await setup();
    const exe = await fakeClaude(project, {
      stdout: '{"result":"OK"}\n',
      body: versionThenProbe('3.1'),
    });
    await platform.settings.update('acadus.agents.claudeCli.executablePath', exe.path, 'user');
    const status = await new ClaudeCliEngine(workspace, LOAD_SAFE).check();
    expect(status.available).toBe(true);
    expect(status.version).toBe('3.1');
  });

  it('a very large prompt is passed whole', async () => {
    const { project, workspace } = await setup();
    const exe = await fakeClaude(project, { stdout: '{"result":"ok"}\n' });
    const prompt = 'x'.repeat(100_000);
    const result = await new ClaudeCliEngine(workspace, LOAD_SAFE)
      .submit(completionJob(exe.path, { prompt }), null)
      .wait({ timeoutMs: 120_000 });
    expect(result.status).toBe('succeeded');
    const [call] = await exe.invocations();
    expect(call?.args[1]).toHaveLength(100_000);
  });
});
