import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NO_OPERATION } from '../../src/contracts';
import { ExecutionServiceKey } from '../../src/contracts/services';
import {
  createExecRegistration,
  lastTarget,
  NodeProcessLauncher,
  producerLockKey,
  acquireLock,
  rememberTarget,
  SmokeBackendsImpl,
  type FileRedirectSpec,
  type ProcessLauncher,
} from '../../src/exec';
import { SmokeBackendsKey } from '../../src/implementation/seams';
import { executionSucceeded } from '../../src/model/execution';
import { InMemoryStateStore } from '../../src/testing';
import { createExpHarness, type ExpHarness } from '../exp/support/harness';
import { expRegistrations } from '../exp/support/setup';
import { createBuiltInHarness, execution, producer, pythonOnPath, script } from './support';

let h: ExpHarness;
afterEach(async () => {
  await h.dispose();
});

async function harness(
  settings: Record<string, unknown> = {},
  launcher?: ProcessLauncher,
): Promise<ExpHarness> {
  return createExpHarness({
    registrations: [
      ...expRegistrations(),
      createExecRegistration(launcher !== undefined ? { launcher } : {}),
    ],
    workspaceSettings: settings,
  });
}

const train = producer({ id: 'train', script: 'scripts/train.py' });

describe('runner selection and the never-switch rule (RUN-01, RUN-03)', () => {
  beforeEach(async () => {
    h = await harness();
  });

  it('with no setting the runner is acadus-exp', async () => {
    expect(execution(h).runnerKind()).toBe('acadus-exp');
    expect(execution(h).runner().id).toBe('acadus-exp');
    const result = await execution(h).runScript(train, NO_OPERATION);
    expect(result.runner).toBe('acadus-exp');
    expect(executionSucceeded(result)).toBe(true);
    expect(await h.fake.callsTo('run')).toHaveLength(1);
  });

  it('the workspace setting chooses the built-in runner, and an unknown name behaves as acadus-exp', async () => {
    await h.platform.settings.update('acadus.runner.kind', 'built-in', 'workspace');
    expect(execution(h).runnerKind()).toBe('built-in');
    expect(execution(h).runner().id).toBe('built-in');
    h.platform.settings.setRaw('acadus.runner.kind', 'slurm', 'workspace');
    expect(execution(h).runnerKind()).toBe('acadus-exp');
    h.platform.settings.setRaw('acadus.runner.kind', '', 'workspace');
    await h.platform.settings.update('acadus.runner.default', 'built-in', 'user');
    expect(execution(h).runnerKind()).toBe('built-in');
    await h.platform.settings.update('acadus.runner.kind', 'acadus-exp', 'workspace');
    expect(execution(h).runnerKind()).toBe('acadus-exp');
  });

  it('testWithNoExecutableNothingRunsAndNothingSwitches', async () => {
    await h.platform.settings.update(
      'acadus.runner.acadusExpExecutable',
      path.join(h.fake.dir, 'gone'),
      'workspace',
    );
    const updatesBefore = h.platform.settings.updates.length;
    const result = await execution(h).runScript(train, NO_OPERATION);
    expect(executionSucceeded(result)).toBe(false);
    expect(result.failureCode).toBe('acadus-exp-missing');
    expect(result.stderr).toContain('acadus-exp');
    expect(result.stderr).toContain(
      'uv tool install git+https://github.com/JetBrains-Research/acadus-exp.git',
    );
    // No record, no process, and above all no change of setting.
    expect(await h.fake.calls()).toHaveLength(0);
    expect(h.platform.settings.updates).toHaveLength(updatesBefore);
    expect(execution(h).runnerKind()).toBe('acadus-exp');
  });

  it('runScript uses the target last chosen for the producer, and none for another producer', async () => {
    await rememberTarget(h.platform.state, 'train', 'box');
    await execution(h).runScript(train, NO_OPERATION);
    await execution(h).runScript(producer({ id: 'eval', script: 'scripts/eval.py' }), NO_OPERATION);
    const [first, second] = await h.fake.callsTo('run');
    expect(first![first!.indexOf('--target') + 1]).toBe('box');
    expect(second).not.toContain('--target');
  });

  it('runProducer takes the explicit request and ignores the remembered target', async () => {
    await rememberTarget(h.platform.state, 'train', 'box');
    await execution(h).runProducer(
      { producer: train, target: 'hpc', params: { lr: '0.1' }, seed: 7 },
      NO_OPERATION,
    );
    const call = (await h.fake.callsTo('run'))[0]!;
    expect(
      call.slice(
        call.indexOf('run'),
        call.indexOf('--timeout') >= 0 ? call.indexOf('--timeout') : undefined,
      ),
    ).toEqual(['run', 'train', '--detach', '--target', 'hpc', '--param', 'lr=0.1', '--seed', '7']);
  });

  it('each call reads the setting again, so a change takes effect on the next run', async () => {
    expect(execution(h).runnerKind()).toBe('acadus-exp');
    await h.platform.settings.update('acadus.runner.kind', 'built-in', 'workspace');
    expect(execution(h).runnerKind()).toBe('built-in');
  });

  it('is registered under the contract key', () => {
    expect(h.workspace.get(ExecutionServiceKey)).toBe(execution(h));
  });
});

describe('runner choice with the built-in runner', () => {
  it('a remembered target does not make the built-in runner refuse the run', async () => {
    if (!pythonOnPath) return;
    h = await createBuiltInHarness();
    await rememberTarget(h.platform.state, 'q', 'box');
    const rel = await script(h, 'q.py', 'print(1)\n');
    const result = await execution(h).runScript(producer({ id: 'q', script: rel }), NO_OPERATION);
    expect(result.failureCode).toBeUndefined();
    expect(result.runner).toBe('built-in');
  });

  it('a launcher given at registration replaces the default one', async () => {
    const specs: FileRedirectSpec[] = [];
    const fakeLauncher: ProcessLauncher = {
      async run(spec) {
        specs.push(spec);
        await writeFile(spec.stdoutFile, 'from the fake launcher\n');
        await writeFile(spec.stderrFile, '');
        return {
          exitCode: 0,
          signal: null,
          recordedExitCode: 0,
          timedOut: false,
          cancelled: false,
        };
      },
    };
    h = await harness({ 'acadus.runner.kind': 'built-in' }, fakeLauncher);
    await mkdir(path.join(h.project.dir, 'scripts'), { recursive: true });
    await writeFile(path.join(h.project.dir, 'scripts', 'a.py'), '');
    const result = await execution(h).runScript(
      producer({ id: 'a', script: 'scripts/a.py', interpreter: process.execPath, env: { X: '1' } }),
      NO_OPERATION,
    );
    expect(result.stdout).toBe('from the fake launcher\n');
    expect(specs).toHaveLength(1);
    expect(specs[0]!.argv).toEqual([process.execPath, path.join(h.project.dir, 'scripts', 'a.py')]);
    expect(specs[0]!.env).toEqual({ X: '1', ACADUS_PROJECT_ROOT: h.project.dir });
    expect(specs[0]!.timeoutMs).toBe(300_000);
    expect(specs[0]!.cwd).toBe(h.project.dir);
  });
});

describe('the last target per producer (SET-18, DSK-51)', () => {
  it('testTheLastTargetPerProducerIsRememberedInTheWorkspaceState', async () => {
    const state = new InMemoryStateStore();
    await rememberTarget(state, 'train', 'cluster');
    await rememberTarget(state, 'eval', 'laptop');
    expect(lastTarget(state, 'train')).toBe('cluster');
    expect(state.get('acadus.lastTargets')).toEqual({ train: 'cluster', eval: 'laptop' });
    await rememberTarget(state, 'train', null);
    expect(lastTarget(state, 'train')).toBeUndefined();
    expect(state.get('acadus.lastTargets')).toEqual({ eval: 'laptop' });
  });

  it('a blank target removes the entry and a blank stored value reads as none', async () => {
    const state = new InMemoryStateStore({ 'acadus.lastTargets': { a: ' ', b: 'x' } });
    expect(lastTarget(state, 'a')).toBeUndefined();
    await rememberTarget(state, 'b', '   ');
    expect(state.get('acadus.lastTargets')).toEqual({ a: ' ' });
    await rememberTarget(state, 'a', undefined);
    expect(state.get('acadus.lastTargets')).toEqual({});
  });

  it('keeps the other producers when one changes, and never mutates the stored object', async () => {
    const stored = { a: '1' };
    const state = new InMemoryStateStore({ 'acadus.lastTargets': stored });
    await rememberTarget(state, 'b', '2');
    expect(stored).toEqual({ a: '1' });
    expect(lastTarget(state, 'a')).toBe('1');
    expect(lastTarget(state, 'b')).toBe('2');
  });
});

describe('the smoke-run seam of the implementation flow', () => {
  beforeEach(async () => {
    h = await harness();
  });
  const seam = () => h.workspace.get(SmokeBackendsKey);

  it('says which runner the settings choose', async () => {
    expect(seam().runnerKind()).toBe('acadus-exp');
    await h.platform.settings.update('acadus.runner.kind', 'built-in', 'workspace');
    expect(seam().runnerKind()).toBe('built-in');
    expect(seam()).toBeInstanceOf(SmokeBackendsImpl);
  });

  it('gives an acadus-exp runner rooted at the worktree, with the project named in every call', async () => {
    const worktree = path.join(h.home, 'worktree');
    await mkdir(worktree, { recursive: true });
    const runner = seam().acadusExpRunner(worktree)!;
    expect(runner.id).toBe('acadus-exp');
    await h.fake.scenario('train', { states: ['running', 'finished'] });
    await h.fake.targets({ status: 'success', default: null, targets: [], problems: [] });
    const result = await runner.run({ producer: train }, NO_OPERATION);
    const calls = await h.fake.calls();
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) expect(call[call.indexOf('--project') + 1]).toBe(worktree);
    // The fake keeps its records under the project it was given: here the worktree.
    expect(result.runId).toBe('train-fake-001');
    expect(result.runner).toBe('acadus-exp');
  });

  it('answers with the missing-program result when acadus-exp is not installed', async () => {
    await h.platform.settings.update(
      'acadus.runner.acadusExpExecutable',
      path.join(h.fake.dir, 'gone'),
      'workspace',
    );
    const result = await seam()
      .acadusExpRunner(h.project.dir)!
      .run({ producer: train }, NO_OPERATION);
    expect(result.failureCode).toBe('acadus-exp-missing');
  });

  it('gives the interpreter the project is configured to use, or none', async () => {
    expect(await seam().projectInterpreter(train)).toBeUndefined();
    const python = path.join(h.project.dir, '.venv', 'bin', 'python');
    await mkdir(path.dirname(python), { recursive: true });
    await writeFile(python, '#!/bin/sh\n');
    await chmod(python, 0o755);
    expect(await seam().projectInterpreter(train)).toBe(python);
    expect(await seam().projectInterpreter({ ...train, interpreter: '/opt/py/bin/python' })).toBe(
      '/opt/py/bin/python',
    );
  });
});

describe('the process launcher', () => {
  beforeEach(async () => {
    h = await harness();
  });

  const launcher = () =>
    new NodeProcessLauncher(h.platform.env, (name) => h.platform.process.findExecutable(name));
  const files = () => ({
    stdoutFile: path.join(h.project.dir, 'out.log'),
    stderrFile: path.join(h.project.dir, 'err.log'),
  });

  it('writes both streams to their files and reports the exit code', async () => {
    const result = await launcher().run({
      argv: ['/bin/sh', '-c', 'echo out; echo err >&2; exit 3'],
      cwd: h.project.dir,
      env: {},
      ...files(),
    });
    expect(result).toMatchObject({
      exitCode: 3,
      signal: null,
      recordedExitCode: 3,
      timedOut: false,
      cancelled: false,
    });
    expect(await readFile(files().stdoutFile, 'utf8')).toBe('out\n');
    expect(await readFile(files().stderrFile, 'utf8')).toBe('err\n');
  });

  it('reports a missing program, a missing working directory and an empty command as start errors', async () => {
    const missing = await launcher().run({
      argv: ['definitely-not-a-program'],
      cwd: h.project.dir,
      env: {},
      ...files(),
    });
    expect(missing.startError?.code).toBe('ENOENT');
    const noDir = await launcher().run({
      argv: ['/bin/sh', '-c', 'true'],
      cwd: path.join(h.project.dir, 'nope'),
      env: {},
      ...files(),
    });
    expect(noDir.startError?.code).toBe('ENOENT');
    const empty = await launcher().run({ argv: [], cwd: h.project.dir, env: {}, ...files() });
    expect(empty.startError?.code).toBe('EINVAL');
    const notExecutable = path.join(h.project.dir, 'plain.txt');
    await writeFile(notExecutable, 'x');
    const denied = await launcher().run({
      argv: [notExecutable],
      cwd: h.project.dir,
      env: {},
      ...files(),
    });
    expect(denied.startError?.code).toBe('EACCES');
  });

  it('adds environment variables to the base environment and removes a variable set to undefined', async () => {
    const result = await launcher().run({
      argv: ['/bin/sh', '-c', 'echo "A=$A HOME_SET=${HOME:-unset}"'],
      cwd: h.project.dir,
      env: { A: '1', HOME: undefined },
      ...files(),
    });
    expect(result.exitCode).toBe(0);
    expect(await readFile(files().stdoutFile, 'utf8')).toBe('A=1 HOME_SET=unset\n');
  });

  it('kills a process that ignores SIGTERM after the grace period', async () => {
    const { CancellationTokenSource } = await import('../../src/contracts');
    const source = new CancellationTokenSource();
    // The child prints a line once its SIGTERM handler is installed; only then is the process asked to end.
    const ready = (async () => {
      for (let i = 0; i < 2_400; i += 1) {
        const text = await readFile(files().stdoutFile, 'utf8').catch(() => '');
        if (text.includes('ready')) break;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      source.cancel();
    })();
    const result = await launcher().run({
      argv: ['/bin/sh', '-c', 'trap "" TERM; echo ready; while true; do sleep 1; done'],
      cwd: h.project.dir,
      env: {},
      token: source.token,
      killGraceMs: 200,
      ...files(),
    });
    await ready;
    expect(result.cancelled).toBe(true);
    expect(result.signal).toBe('SIGKILL');
    expect(result.recordedExitCode).toBe(137);
  }, 60_000);

  it('does not start anything with a token that was cancelled before the run', async () => {
    const { CancellationTokenSource } = await import('../../src/contracts');
    const source = new CancellationTokenSource();
    source.cancel();
    const result = await launcher().run({
      argv: ['/bin/sh', '-c', 'sleep 30'],
      cwd: h.project.dir,
      env: {},
      token: source.token,
      ...files(),
    });
    expect(result.cancelled).toBe(true);
  });
});

describe('the producer lock (XC-43)', () => {
  it('hands the lock to the callers in order', async () => {
    const order: string[] = [];
    const key = producerLockKey('/p', 'train');
    const one = await acquireLock(key);
    const two = acquireLock(key).then((release) => {
      order.push('two');
      return release;
    });
    const three = acquireLock(key).then((release) => {
      order.push('three');
      return release;
    });
    order.push('one');
    await Promise.resolve();
    expect(order).toEqual(['one']);
    one();
    (await two)();
    (await three)();
    expect(order).toEqual(['one', 'two', 'three']);
  });

  it('keys by project and producer, and releasing twice does no harm', async () => {
    const a = await acquireLock(producerLockKey('/p', 'a'));
    const b = await acquireLock(producerLockKey('/p', 'b'));
    const otherProject = await acquireLock(producerLockKey('/q', 'a'));
    a();
    a();
    b();
    otherProject();
    const again = await acquireLock(producerLockKey('/p', 'a'));
    again();
  });
});
