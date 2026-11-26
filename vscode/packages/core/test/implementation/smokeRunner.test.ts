import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  CancellationTokenSource,
  NodeEnvironment,
  NodeFileSystem,
  NodeProcessRunner,
  SystemClock,
  NO_OPERATION,
  operation,
  type ExecutionResult,
  type Producer,
  type ProducerRunner,
  type RunRequest,
} from '../../src';
import { RunnerSmokeRunner, SmokeBackendsKey, type SmokeBackends } from '../../src/implementation';
import { createTestWorkspace } from '../../src/testing';
import { useTempProjects } from '../../src/testing/vitest';

const temp = useTempProjects();
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

function producer(overrides: Partial<Producer> = {}): Producer {
  return {
    id: 'probe',
    script: 'scripts/probe.py',
    interpreter: 'project',
    inputs: [],
    artifacts: [],
    args: [],
    env: {},
    cwd: null,
    tests: [],
    ...overrides,
  };
}

function result(overrides: Partial<ExecutionResult> = {}): ExecutionResult {
  return { exitCode: 0, stdout: '', stderr: '', durationMs: 5, ...overrides };
}

class ScriptedRunner implements ProducerRunner {
  readonly id = 'acadus-exp';
  readonly requests: RunRequest[] = [];
  constructor(private readonly answer: ExecutionResult) {}
  run(request: RunRequest): Promise<ExecutionResult> {
    this.requests.push(request);
    return Promise.resolve(this.answer);
  }
}

/** A workspace over test doubles with the smoke backends scripted. */
function exp(
  answer: ExecutionResult,
  kind: SmokeBackends['runnerKind'] extends () => infer K ? K : never = 'acadus-exp',
) {
  const runner = new ScriptedRunner(answer);
  const roots: string[] = [];
  const backends: SmokeBackends = {
    runnerKind: () => kind,
    acadusExpRunner: (root) => {
      roots.push(root);
      return runner;
    },
    projectInterpreter: () => Promise.resolve(undefined),
  };
  const { workspace, platform } = createTestWorkspace({
    root: '/project',
    registrations: [(registry) => registry.register(SmokeBackendsKey, () => backends)],
  });
  return { smoke: new RunnerSmokeRunner(workspace), runner, roots, platform, workspace };
}

describe('the default smoke runner with acadus-exp', () => {
  it('runs in the worktree with the smoke configuration', async () => {
    const { smoke, runner, roots } = exp(result({ runId: 'probe-fake-001', state: 'finished' }));
    const out = await smoke.run(
      '/wt',
      producer(),
      { producer: 'probe', target: 'box', params: { n: '5' } },
      NO_OPERATION,
    );
    expect(out).toEqual({ passed: true, runId: 'probe-fake-001', message: 'probe-fake-001' });
    expect(roots).toEqual(['/wt']);
    expect(runner.requests[0]).toMatchObject({ target: 'box', params: { n: '5' } });
    expect(runner.requests[0]?.producer.id).toBe('probe');
  });

  it('a run without a record passes with the runner name', async () => {
    const { smoke } = exp(result());
    const out = await smoke.run('/wt', producer(), { producer: 'probe', params: {} }, NO_OPERATION);
    expect(out).toEqual({ passed: true, runId: null, message: 'acadus-exp' });
  });

  it('a failed acadus-exp run fails the check with the run id and the last line of stderr', async () => {
    const { smoke } = exp(
      result({
        exitCode: 2,
        stderr: 'Traceback (most recent call last):\n  ...\nValueError: boom\n\n',
        runId: 'probe-fake-001',
      }),
    );
    const out = await smoke.run('/wt', producer(), { producer: 'probe', params: {} }, NO_OPERATION);
    expect(out.passed).toBe(false);
    expect(out.runId).toBe('probe-fake-001');
    expect(out.message).toBe('run probe-fake-001: ValueError: boom');
  });

  it('with no stderr the message is the failure code, then the exit code', async () => {
    const withCode = exp(result({ exitCode: 1, failureCode: 'target-unreachable' }));
    expect(
      (await withCode.smoke.run('/wt', producer(), { producer: 'probe', params: {} }, NO_OPERATION))
        .message,
    ).toBe('target-unreachable');
    const plain = exp(result({ exitCode: 3 }));
    expect(
      (await plain.smoke.run('/wt', producer(), { producer: 'probe', params: {} }, NO_OPERATION))
        .message,
    ).toBe('exit code 3');
  });

  it('a missing acadus-exp is a failure that names it', async () => {
    const { smoke } = exp(
      result({
        exitCode: -1,
        stderr: 'acadus-exp was not found. Install it with `uv tool install acadus-exp`.',
        failureCode: 'acadus-exp-missing',
      }),
    );
    const out = await smoke.run('/wt', producer(), { producer: 'probe', params: {} }, NO_OPERATION);
    expect(out.passed).toBe(false);
    expect(out.message).toContain('acadus-exp');
  });

  it('a run that exited 0 but was cancelled, timed out or has a failure code is not a pass', async () => {
    for (const extra of [{ cancelled: true }, { timedOut: true }, { failureCode: 'x' }]) {
      const { smoke } = exp(result(extra));
      expect(
        (await smoke.run('/wt', producer(), { producer: 'probe', params: {} }, NO_OPERATION))
          .passed,
      ).toBe(false);
    }
  });

  it('the message of a failure is cut to 500 characters after the run id', async () => {
    const { smoke } = exp(result({ exitCode: 1, stderr: 'e'.repeat(2000), runId: 'r1' }));
    const out = await smoke.run('/wt', producer(), { producer: 'probe', params: {} }, NO_OPERATION);
    expect(out.message).toBe(`run r1: ${'e'.repeat(500)}`);
  });

  it('without a runner the check fails and says so', async () => {
    const { workspace } = createTestWorkspace({
      registrations: [
        (registry) =>
          registry.register(SmokeBackendsKey, () => ({
            runnerKind: () => 'acadus-exp',
            acadusExpRunner: () => undefined,
            projectInterpreter: () => Promise.resolve(undefined),
          })),
      ],
    });
    const out = await new RunnerSmokeRunner(workspace).run(
      '/wt',
      producer(),
      { producer: 'probe', params: {} },
      NO_OPERATION,
    );
    expect(out.passed).toBe(false);
    expect(out.message).toBe(
      'The acadus-exp runner is not available, so the smoke run was not started.',
    );
  });

  it('follows the runner setting when no backends are registered', async () => {
    const { workspace, platform } = createTestWorkspace();
    await platform.settings.update('acadus.runner.kind', 'built-in', 'workspace');
    const out = await new RunnerSmokeRunner(workspace).run(
      '/wt',
      producer(),
      { producer: 'probe', params: { n: '5' } },
      NO_OPERATION,
    );
    expect(out.message).toContain('does not take parameters');
  });
});

describe('the default smoke runner with the built-in runner', () => {
  it('refuses parameters and command producers with a reason and starts nothing', async () => {
    const { smoke, platform } = exp(result(), 'built-in');
    const withParams = await smoke.run(
      '/wt',
      producer(),
      { producer: 'probe', params: { n: '5', m: '6' } },
      NO_OPERATION,
    );
    expect(withParams.passed).toBe(false);
    expect(withParams.message).toBe(
      "The built-in runner does not take parameters, and the plan's smoke configuration has n, m. Select acadus-exp as the runner in the Acadus settings (acadus.runner.kind), or remove the parameters from the plan.",
    );
    const command = await smoke.run(
      '/wt',
      producer({ id: 'cmd', script: '', run: { kind: 'command', argv: ['make'] } }),
      { producer: 'cmd', params: {} },
      NO_OPERATION,
    );
    expect(command.message).toBe(
      "The built-in runner runs Python scripts only, and 'cmd' runs a command command. Select acadus-exp as the runner in the Acadus settings (acadus.runner.kind).",
    );
    expect(platform.process.calls).toEqual([]);
  });

  it('says so when no Python interpreter is found', async () => {
    const { smoke, platform } = exp(result(), 'built-in');
    platform.process.when(['python3', '--version'], {
      startError: { code: 'ENOENT', message: 'x' },
    });
    platform.process.when(['python', '--version'], { exitCode: 127 });
    const out = await smoke.run('/wt', producer(), { producer: 'probe', params: {} }, NO_OPERATION);
    expect(out).toEqual({
      passed: false,
      runId: null,
      message: 'No Python interpreter was found for the built-in runner.',
    });
  });

  it('falls back from python3 to python and runs the script with the project root set', async () => {
    const { smoke, platform } = exp(result(), 'built-in');
    platform.fs.setFile('/wt/scripts/probe.py', 'print(1)');
    platform.process.when(['python3', '--version'], {
      startError: { code: 'ENOENT', message: 'x' },
    });
    platform.process.when(['python', '--version'], { stdout: 'Python 3.12\n' });
    platform.process.when(['python', '/wt/scripts/probe.py', 'a', 'b'], { exitCode: 0 });
    const out = await smoke.run(
      '/wt',
      producer({ args: ['a', 'b'], env: { MODE: 'smoke' }, cwd: 'sub' }),
      { producer: 'probe', params: {} },
      NO_OPERATION,
    );
    expect(out).toEqual({
      passed: true,
      runId: null,
      message: 'built-in runner, exit code 0, no run record',
    });
    const call = platform.process.callsTo('python').find((c) => c.argv.length > 2)!;
    expect(call.cwd).toBe(path.join('/wt', 'sub'));
    expect(call.env).toEqual({ MODE: 'smoke', ACADUS_PROJECT_ROOT: '/wt' });
    expect(call.timeoutMs).toBe(300_000);
  });

  it("prefers the producer's own interpreter when it exists, then the project's", async () => {
    const own = exp(result(), 'built-in');
    own.platform.fs.setFile('/wt/scripts/probe.py', '');
    own.platform.fs.setFile('/opt/py/bin/python', '');
    own.platform.process.when(['/opt/py/bin/python', '**'], { exitCode: 0 });
    await own.smoke.run(
      '/wt',
      producer({ interpreter: '/opt/py/bin/python' }),
      { producer: 'probe', params: {} },
      NO_OPERATION,
    );
    expect(own.platform.process.calls[0]?.argv[0]).toBe('/opt/py/bin/python');

    const configured = createTestWorkspace({
      registrations: [
        (registry) =>
          registry.register(SmokeBackendsKey, () => ({
            runnerKind: () => 'built-in' as const,
            acadusExpRunner: () => undefined,
            projectInterpreter: () => Promise.resolve('/venv/bin/python'),
          })),
      ],
    });
    configured.platform.fs.setFile('/wt/scripts/probe.py', '');
    configured.platform.process.when(['/venv/bin/python', '**'], { exitCode: 0 });
    await new RunnerSmokeRunner(configured.workspace).run(
      '/wt',
      producer(),
      { producer: 'probe', params: {} },
      NO_OPERATION,
    );
    expect(configured.platform.process.calls[0]?.argv[0]).toBe('/venv/bin/python');

    // A named interpreter that does not exist falls through to python3.
    const missing = exp(result(), 'built-in');
    missing.platform.fs.setFile('/wt/scripts/probe.py', '');
    missing.platform.process.when(['python3', '--version'], { stdout: 'Python 3\n' });
    missing.platform.process.when(['python3', '/wt/scripts/probe.py'], { exitCode: 0 });
    const out = await missing.smoke.run(
      '/wt',
      producer({ interpreter: '/gone/python' }),
      { producer: 'probe', params: {} },
      NO_OPERATION,
    );
    expect(out.passed).toBe(true);
  });

  it('reports a missing script', async () => {
    const { smoke, platform } = exp(result(), 'built-in');
    platform.process.when(['python3', '--version'], { stdout: 'Python 3\n' });
    const out = await smoke.run('/wt', producer(), { producer: 'probe', params: {} }, NO_OPERATION);
    expect(out.message).toBe(
      "The script scripts/probe.py of 'probe' does not exist in the worktree.",
    );
  });

  it('a folder where the script should be is a missing script', async () => {
    const { smoke, platform } = exp(result(), 'built-in');
    platform.process.when(['python3', '--version'], { stdout: 'Python 3\n' });
    await platform.fs.mkdir('/wt/scripts/probe.py');
    const out = await smoke.run('/wt', producer(), { producer: 'probe', params: {} }, NO_OPERATION);
    expect(out.passed).toBe(false);
    expect(out.message).toContain('does not exist in the worktree');
  });

  it('an absolute script path is used as it is', async () => {
    const { smoke, platform } = exp(result(), 'built-in');
    platform.fs.setFile('/elsewhere/probe.py', '');
    platform.process.when(['python3', '--version'], { stdout: 'Python 3\n' });
    platform.process.when(['python3', '/elsewhere/probe.py'], { exitCode: 0 });
    const out = await smoke.run(
      '/wt',
      producer({ script: '/elsewhere/probe.py' }),
      { producer: 'probe', params: {} },
      NO_OPERATION,
    );
    expect(out.passed).toBe(true);
  });

  it('a failing script reports the last line of its error', async () => {
    const { smoke, platform } = exp(result(), 'built-in');
    platform.fs.setFile('/wt/scripts/probe.py', '');
    platform.process.when(['python3', '--version'], { stdout: 'Python 3\n' });
    platform.process.when(['python3', '/wt/scripts/probe.py'], {
      exitCode: 3,
      stderr: 'warming up\nbad input\n\n',
    });
    const out = await smoke.run('/wt', producer(), { producer: 'probe', params: {} }, NO_OPERATION);
    expect(out).toEqual({ passed: false, runId: null, message: 'bad input' });
  });

  it('a silent failure says the exit code', async () => {
    const { smoke, platform } = exp(result(), 'built-in');
    platform.fs.setFile('/wt/scripts/probe.py', '');
    platform.process.when(['python3', '--version'], { stdout: 'Python 3\n' });
    platform.process.when(['python3', '/wt/scripts/probe.py'], { exitCode: 7 });
    expect(
      (await smoke.run('/wt', producer(), { producer: 'probe', params: {} }, NO_OPERATION)).message,
    ).toBe('exit code 7');
  });

  it('a script that cannot start is reported with the reason', async () => {
    const { smoke, platform } = exp(result(), 'built-in');
    platform.fs.setFile('/wt/scripts/probe.py', '');
    platform.process.when(['python3', '--version'], { stdout: 'Python 3\n' });
    platform.process.when(['python3', '/wt/scripts/probe.py'], {
      startError: { code: 'ENOENT', message: 'no such directory' },
    });
    expect(
      (await smoke.run('/wt', producer(), { producer: 'probe', params: {} }, NO_OPERATION)).message,
    ).toBe('The smoke run could not start: no such directory');
  });

  it('a script that is too slow is stopped after the execution timeout', async () => {
    const { smoke, platform } = exp(result(), 'built-in');
    await platform.settings.update('acadus.execution.timeoutSeconds', 1, 'user');
    platform.fs.setFile('/wt/scripts/probe.py', '');
    platform.process.when(['python3', '--version'], { stdout: 'Python 3\n' });
    platform.process.when(['python3', '/wt/scripts/probe.py'], { hang: true });
    const out = await smoke.run('/wt', producer(), { producer: 'probe', params: {} }, NO_OPERATION);
    expect(out.message).toBe('The smoke run did not finish in 1 s (the execution timeout).');
  });

  it('a cancelled run says so', async () => {
    const { smoke, platform } = exp(result(), 'built-in');
    platform.fs.setFile('/wt/scripts/probe.py', '');
    platform.process.when(['python3', '--version'], { stdout: 'Python 3\n' });
    platform.process.when(['python3', '/wt/scripts/probe.py'], { hang: true });
    const source = new CancellationTokenSource();
    const pending = smoke.run(
      '/wt',
      producer(),
      { producer: 'probe', params: {} },
      operation({ token: source.token }),
    );
    setTimeout(() => source.cancel(), 30);
    expect((await pending).message).toBe('The smoke run was cancelled.');
  });

  it('names the newest run record the script wrote, and only records of this producer written since the start', async () => {
    const real = await temp.create();
    const wt = real.dir;
    const env = new NodeEnvironment();
    const { workspace } = createTestWorkspace({
      root: wt,
      platform: {
        fs: new NodeFileSystem(),
        process: new NodeProcessRunner(env),
        env,
        clock: new SystemClock(),
      },
      registrations: [
        (registry) =>
          registry.register(SmokeBackendsKey, () => ({
            runnerKind: () => 'built-in' as const,
            acadusExpRunner: () => undefined,
            projectInterpreter: () => Promise.resolve(undefined),
          })),
      ],
    });
    await mkdir(path.join(wt, 'scripts'), { recursive: true });
    await mkdir(path.join(wt, '.acadus', 'runs'), { recursive: true });
    // An older record of the same producer, and a record of another producer, must not be named.
    await writeFile(path.join(wt, '.acadus', 'runs', 'probe-old.json'), '{}');
    const { utimes } = await import('node:fs/promises');
    const old = new Date(Date.now() - 3_600_000);
    await utimes(path.join(wt, '.acadus', 'runs', 'probe-old.json'), old, old);
    await writeFile(path.join(wt, '.acadus', 'runs', 'other-new.json'), '{}');
    await writeFile(
      path.join(wt, 'scripts', 'probe.js'),
      [
        "const fs = require('node:fs');",
        "const path = require('node:path');",
        'const root = process.env.ACADUS_PROJECT_ROOT;',
        "fs.writeFileSync(path.join(root, 'ran-in.txt'), root + '|' + process.cwd() + '|' + process.argv.slice(2).join(',') + '|' + process.env.MODE);",
        "fs.writeFileSync(path.join(root, '.acadus', 'runs', 'probe-2026-10-31T10-00-00-001.json'), '{}');",
      ].join('\n'),
    );
    const smoke = new RunnerSmokeRunner(workspace);
    const out = await smoke.run(
      wt,
      producer({
        script: 'scripts/probe.js',
        interpreter: process.execPath,
        args: ['x', 'y'],
        env: { MODE: 'smoke' },
      }),
      { producer: 'probe', params: {} },
      NO_OPERATION,
    );
    expect(out).toEqual({
      passed: true,
      runId: 'probe-2026-10-31T10-00-00-001',
      message: 'probe-2026-10-31T10-00-00-001',
    });
    const { readFile, realpath } = await import('node:fs/promises');
    const ranIn = (await readFile(path.join(wt, 'ran-in.txt'), 'utf8')).split('|');
    expect(await realpath(ranIn[0]!)).toBe(await realpath(wt));
    expect(await realpath(ranIn[1]!)).toBe(await realpath(wt));
    expect(ranIn[2]).toBe('x,y');
    expect(ranIn[3]).toBe('smoke');

    // A failing script names the record it wrote before failing.
    await writeFile(
      path.join(wt, 'scripts', 'fail.js'),
      "require('node:fs').writeFileSync(require('node:path').join(process.env.ACADUS_PROJECT_ROOT, '.acadus', 'runs', 'fail-1.json'), '{}'); console.error('first'); console.error('the reason'); process.exit(4);",
    );
    const failed = await smoke.run(
      wt,
      producer({ id: 'fail', script: 'scripts/fail.js', interpreter: process.execPath }),
      { producer: 'fail', params: {} },
      NO_OPERATION,
    );
    expect(failed).toEqual({ passed: false, runId: 'fail-1', message: 'run fail-1: the reason' });
  });

  it('a script in a folder with spaces and non-ASCII letters runs there', async () => {
    const real = await temp.create(undefined, { hostileName: true });
    const wt = real.dir;
    const env = new NodeEnvironment();
    const { workspace } = createTestWorkspace({
      root: wt,
      platform: {
        fs: new NodeFileSystem(),
        process: new NodeProcessRunner(env),
        env,
        clock: new SystemClock(),
      },
      registrations: [
        (registry) =>
          registry.register(SmokeBackendsKey, () => ({
            runnerKind: () => 'built-in' as const,
            acadusExpRunner: () => undefined,
            projectInterpreter: () => Promise.resolve(undefined),
          })),
      ],
    });
    await mkdir(path.join(wt, 'sk ripts'), { recursive: true });
    await writeFile(path.join(wt, 'sk ripts', 'ok.js'), 'process.exit(0)');
    const out = await new RunnerSmokeRunner(workspace).run(
      wt,
      producer({ script: 'sk ripts/ok.js', interpreter: process.execPath }),
      { producer: 'probe', params: {} },
      NO_OPERATION,
    );
    expect(out.passed).toBe(true);
    expect(out.message).toBe('built-in runner, exit code 0, no run record');
  });
});
