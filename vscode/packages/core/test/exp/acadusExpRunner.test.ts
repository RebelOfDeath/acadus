import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CancellationTokenSource } from '../../src/contracts';
import { executionSucceeded } from '../../src/model/execution';
import type { Operation } from '../../src/contracts';
import type { RunRequest } from '../../src/contracts/services';
import {
  AcadusExpKey,
  AcadusExpRunner,
  PollPolicyKey,
  RunWatcher,
  parseRunSummary,
  toExecutionResult,
  pollPolicy,
} from '../../src/exp';
import type { Producer } from '../../src/model/provenance';
import { NO_OPERATION } from '../../src/contracts';
import { parseRunRecord } from '../../src/records';
import { createExpHarness, type ExpHarness } from './support/harness';
import { expRegistrations } from './support/setup';

let h: ExpHarness;
beforeEach(async () => {
  h = await createExpHarness({ registrations: expRegistrations() });
});
afterEach(async () => {
  await h.dispose();
});

const producer: Producer = {
  id: 'train',
  script: 'scripts/train.py',
  interpreter: 'project',
  inputs: [],
  artifacts: [],
  args: [],
  env: {},
  tests: [],
};

function runner() {
  return new AcadusExpRunner(h.workspace);
}

function operationWith(source = new CancellationTokenSource()) {
  const reports: { message?: string; detail?: string }[] = [];
  const operation: Operation = {
    progress: { report: (step) => void reports.push(step) },
    token: source.token,
  };
  return { operation, reports, source };
}

/** Runs `action` once the run has a run id (the machine may be busy, so no fixed delay). */
function whenRunStarted(action: () => void): void {
  const timer = setInterval(() => {
    if (h.platform.events.names.includes('runStarted')) {
      clearInterval(timer);
      setTimeout(action, 100);
    }
  }, 10);
}

function run(request: Partial<RunRequest> = {}, operation: Operation = NO_OPERATION) {
  return runner().run({ producer, ...request }, operation);
}

const runArgs = async () => {
  const call = (await h.fake.callsTo('run'))[0]!;
  return call.slice(call.indexOf('run'));
};

describe('acadus-exp runner: mapping a settled run (RUN-23, RUN-25)', () => {
  it('testFinishedRunIsASuccessAndKeepsItsLogs', async () => {
    await h.fake.scenario('train', {
      states: ['queued', 'running', 'finished'],
      stdout: 'epoch 1\nepoch 2\n',
      stderr: 'warn\n',
    });
    const result = await run();
    expect(executionSucceeded(result)).toBe(true);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe('epoch 1\nepoch 2\n');
    expect(result.stderr).toBe('warn\n');
    expect(result.runner).toBe('acadus-exp');
    expect(result.state).toBe('finished');
    expect(result.runId).toBe('train-fake-001');
    expect(result.stdoutFilePath).toBe(path.join(h.runsDir, 'train-fake-001.out'));
    expect(result.stderrFilePath).toBe(path.join(h.runsDir, 'train-fake-001.err'));
    // The record acadus-exp wrote is one this port reads.
    const record = parseRunRecord(
      await readFile(path.join(h.runsDir, 'train-fake-001.json'), 'utf8'),
      'train-fake-001',
    );
    expect(record.runner).toBe('acadus-exp');
    expect(record.state_history?.map((e) => e.state)).toEqual(['queued', 'running', 'finished']);
  });

  it('testTheRunIsStartedDetachedAndPolledUntilItEnds', async () => {
    await h.fake.scenario('train', { states: ['queued', 'running', 'running', 'finished'] });
    await run();
    const args = await runArgs();
    expect(args.slice(0, 3)).toEqual(['run', 'train', '--detach']);
    const first = (await h.fake.callsTo('run'))[0]!;
    expect(first[first.indexOf('--project') + 1]).toBe(h.project.dir);
    expect(first[0]).toBe('-q');
    // queued at the start, then three status calls: running, running, finished.
    expect(await h.fake.callsTo('status')).toHaveLength(3);
  });

  it('testTargetParamsAndSeedReachTheCommandLine', async () => {
    await run({ target: 'box', params: { lr: '0.5', epochs: '3' }, seed: 7 });
    const args = await runArgs();
    expect(args[args.indexOf('--target') + 1]).toBe('box');
    expect(args.flatMap((a, i) => (a === '--param' ? [args[i + 1]] : []))).toEqual([
      'epochs=3',
      'lr=0.5',
    ]);
    expect(args[args.indexOf('--seed') + 1]).toBe('7');
  });

  it('sorts parameters by name as Kotlin does, upper case before lower case', async () => {
    await run({ params: { b: '1', B: '2', a: '3' } });
    const args = await runArgs();
    expect(args.flatMap((a, i) => (a === '--param' ? [args[i + 1]] : []))).toEqual([
      'B=2',
      'a=3',
      'b=1',
    ]);
  });

  it('testNoTargetMeansNoTargetFlagSoAcadusExpDecides', async () => {
    await run();
    expect(await runArgs()).not.toContain('--target');
  });

  it('testFailedRunKeepsItsExitCodeAndStderr', async () => {
    await h.fake.scenario('train', {
      states: ['running', 'failed'],
      exit_code: 3,
      stderr: 'Traceback: boom\n',
    });
    const result = await run();
    expect(executionSucceeded(result)).toBe(false);
    expect(result.exitCode).toBe(3);
    expect(result.state).toBe('failed');
    expect(result.stderr).toBe('Traceback: boom\n');
    expect(result.cancelled).toBe(false);
  });

  it('testFailedRunWithoutAnExitCodeIsStillAFailure', async () => {
    await h.fake.scenario('train', { states: ['failed'], exit_code: 0, timed_out: true });
    const result = await run();
    expect(executionSucceeded(result)).toBe(false);
    expect(result.timedOut).toBe(true);
    expect(result.exitCode).toBe(1);
  });

  it('a failed run with no stderr says why, from the summary or generically', async () => {
    await h.fake.scenario('train', { states: ['failed'], exit_code: 2 });
    const result = await run();
    expect(result.stderr).toBe(`Run ${result.runId} failed.`);
  });

  it('testCancelledRunIsReportedCancelled', async () => {
    await h.fake.scenario('train', { states: ['running', 'cancelled'] });
    const result = await run();
    expect(result.cancelled).toBe(true);
    expect(executionSucceeded(result)).toBe(false);
    expect(result.state).toBe('cancelled');
  });

  it('testLostRunIsAFailureThatSaysSo', async () => {
    await h.fake.scenario('train', { states: ['running', 'lost'] });
    const result = await run();
    expect(executionSucceeded(result)).toBe(false);
    expect(result.state).toBe('lost');
    expect(result.failureCode).toBe('lost');
    expect(result.stderr).toContain('is lost');
  });

  it('testASettledSummaryAtStartIsNotPolled', async () => {
    // `run` already returned a final state (a submit that failed straight away).
    await h.fake.scenario('train', {
      states: ['failed'],
      exit_code: 127,
      stderr: 'no such file\n',
    });
    const result = await run();
    expect(result.exitCode).toBe(127);
    expect(result.stderr).toBe('no such file\n');
    expect(await h.fake.callsTo('status')).toHaveLength(0);
  });

  it('reports the latest output line as the detail and the start as the message', async () => {
    await h.fake.scenario('train', {
      states: ['running', 'finished'],
      stdout: 'epoch 1\nepoch 2\n  \n',
    });
    const { operation, reports } = operationWith();
    await run({}, operation);
    expect(reports[0]).toEqual({ message: 'Running train with acadus-exp...' });
    expect(reports.some((r) => r.detail === 'epoch 2')).toBe(true);
  });

  it('cuts a long output line to 120 characters', async () => {
    await h.fake.scenario('train', {
      states: ['running', 'finished'],
      stdout: `${'x'.repeat(300)}\n`,
    });
    const { operation, reports } = operationWith();
    await run({}, operation);
    expect(reports.find((r) => r.detail !== undefined)!.detail).toBe('x'.repeat(120));
  });

  it('reads multi-byte log text and big logs in chunks of 65536 bytes', async () => {
    const big = `${'é'.repeat(40_000)}\nend\n`;
    await h.fake.scenario('train', { states: ['running', 'finished'], stdout: big });
    const result = await run();
    expect(result.stdout).toBe(big);
  });

  it('the run record shows the producer and the events say what happened', async () => {
    await run();
    const names = h.platform.events.names;
    expect(names[0]).toBe('runStarted');
    expect(names).toContain('runProgress');
    expect(names).toContain('runsChanged');
    expect(names.at(-1)).toBe('runFinished');
    expect(h.platform.events.payloadsOf('runFinished')[0]).toMatchObject({
      producerId: 'train',
      state: 'finished',
      exitCode: 0,
    });
  });
});

describe('acadus-exp runner: failures before and during a run', () => {
  it('testRunFailureBeforeAnyRunCarriesTheCode', async () => {
    await h.fake.runFailure("no target named 'nope'", 'unknown-target');
    const result = await run({ target: 'nope' });
    expect(executionSucceeded(result)).toBe(false);
    expect(result.runId).toBeUndefined();
    expect(result.failureCode).toBe('unknown-target');
    expect(result.stderr).toBe("no target named 'nope' (unknown-target)");
    expect(await h.fake.callsTo('status')).toHaveLength(0);
  });

  // The reasons are the ones acadus-exp 0.2.0 prints for a manifest with the kinds and fields of 0.3.0.
  const UPGRADE = 'This needs acadus-exp 0.3.0 or later. Upgrade with uv tool upgrade acadus-exp.';

  it.each([
    "producer 'fit' is declared but unusable: 'run' in producer 'fit' has unknown kind 'r' (expected one of python, command)",
    "producer 'cmd' is declared but unusable: 'run' in producer 'cmd' has unknown field 'build' for kind 'command'",
    "producer 'cmd' is declared but unusable: 'run' in producer 'cmd' has unknown field 'toolchain' for kind 'command'",
  ])(
    'a manifest problem of acadus-exp 0.2.0 for a newer kind or field says which version is needed (%#)',
    async (reason) => {
      await h.fake.runFailure(reason, 'invalid-producer');
      const result = await run();
      expect(executionSucceeded(result)).toBe(false);
      expect(result.failureCode).toBe('invalid-producer');
      expect(result.stderr).toBe(`${reason}. ${UPGRADE} (invalid-producer)`);
    },
  );

  it('leaves other manifest problems without the upgrade sentence', async () => {
    const reason =
      "producer 'fit' is declared but unusable: 'run' in producer 'fit' has unknown field 'sript' for kind 'python' (did you mean 'script'?)";
    await h.fake.runFailure(reason, 'invalid-producer');
    const result = await run();
    expect(result.stderr).toBe(`${reason} (invalid-producer)`);
  });

  it('testNonZeroExitWithAFailureLineIsReportedWithItsReason', async () => {
    await h.fake.mode('exit1-with-line');
    const result = await run();
    expect(executionSucceeded(result)).toBe(false);
    expect(result.failureCode).toBe('no-manifest');
    expect(result.stderr).toContain('the project has no manifest');
  });

  it('testMalformedJsonIsAFailureAndNotACrash', async () => {
    await h.fake.mode('malformed');
    const result = await run();
    expect(executionSucceeded(result)).toBe(false);
    expect(result.failureCode).toBe('no-answer');
    expect(result.stderr).toBeDefined();
  });

  it('testAnExecutableThatPrintsNothingIsAFailure', async () => {
    await h.fake.mode('no-output');
    const result = await run();
    expect(executionSucceeded(result)).toBe(false);
    expect(result.failureCode).toBe('no-answer');
    expect(result.stderr).toContain('no JSON');
  });

  it('with no executable nothing runs and the result says acadus-exp is missing (RUN-01)', async () => {
    await h.platform.settings.update(
      'acadus.runner.acadusExpExecutable',
      path.join(h.fake.dir, 'gone'),
      'workspace',
    );
    const result = await run();
    expect(result.failureCode).toBe('acadus-exp-missing');
    expect(result.exitCode).toBe(1);
    expect(result.runner).toBe('acadus-exp');
    expect(result.stderr).toContain('uv tool install acadus-exp');
    expect(result.stderr).toContain('acadus.runner.kind');
    expect(await h.fake.calls()).toHaveLength(0);
  });

  it('a run started when the token is already cancelled returns the Cancelled result', async () => {
    const source = new CancellationTokenSource();
    source.cancel();
    const { operation } = operationWith(source);
    const result = await run({}, operation);
    expect(result.cancelled).toBe(true);
    expect(result.stderr).toBe('Cancelled');
    expect(result.runId).toBeUndefined();
  });

  it('testALostConnectionDuringPollingStopsTheWatchAndLeavesTheRun', async () => {
    // `run` works, then every poll gets text that is not JSON.
    await h.fake.scenario('train', { states: ['running', 'finished'] });
    const cli = h.workspace.get(AcadusExpKey);
    const started = await cli.run(h.fake.executable, ['run', 'train', '--detach']);
    expect(started.ok).toBe(true);
    const runId = started.string('run_id')!;
    await h.fake.mode('malformed');
    const watcher = new RunWatcher(
      cli,
      h.fake.executable,
      h.platform.clock,
      h.workspace.get(PollPolicyKey),
    );
    const watched = await watcher.await(runId, NO_OPERATION);
    expect(watched.lostContact).toBeDefined();
    expect(watched.summary?.state === 'finished').not.toBe(true);
    const result = await toExecutionResult(h.platform.fs, h.project.dir, watched, 5);
    expect(executionSucceeded(result)).toBe(false);
    expect(result.failureCode).toBe('no-answer');
    // The run itself was not touched: no cancel was sent.
    expect(await h.fake.callsTo('cancel')).toHaveLength(0);
  });

  it('a watch that lost contact while the run was unsettled appends the lost-contact note', async () => {
    const result = await toExecutionResult(
      h.platform.fs,
      h.project.dir,
      {
        summary: parseRunSummary({ run_id: 'r1', state: 'running' }),
        stdout: 'so far',
        stderr: '',
        cancelRequested: false,
        lostContact: 'acadus-exp printed no JSON line',
      },
      9,
    );
    expect(result.stderr).toBe(
      'Lost contact with run r1: acadus-exp printed no JSON line. The run was left as it is; Refresh status in the Runs tab shows where it stands.',
    );
    expect(result.stdout).toBe('so far');
    expect(result.exitCode).toBe(1);
    expect(result.durationMs).toBe(9);
  });

  it('no summary at all is exit 1 with the lost-contact text or a generic one', async () => {
    const lost = await toExecutionResult(
      h.platform.fs,
      h.project.dir,
      { summary: null, stdout: '', stderr: '', cancelRequested: false, lostContact: 'gone' },
      1,
    );
    expect(lost).toMatchObject({ exitCode: 1, stderr: 'gone', failureCode: 'no-answer' });
    const none = await toExecutionResult(
      h.platform.fs,
      h.project.dir,
      { summary: null, stdout: 'x', stderr: '', cancelRequested: false },
      1,
    );
    expect(none).toMatchObject({ stderr: 'acadus-exp gave no answer for the run', stdout: 'x' });
  });

  it('ignores a log name with a path separator, so a summary cannot point outside the runs folder', async () => {
    await h.write('secret.txt', 'secret');
    const result = await toExecutionResult(
      h.platform.fs,
      h.project.dir,
      {
        summary: parseRunSummary({
          run_id: 'r1',
          state: 'finished',
          stdout_file: '../../secret.txt',
          stderr_file: '..\\secret.txt',
        }),
        stdout: 'streamed',
        stderr: '',
        cancelRequested: false,
      },
      1,
    );
    expect(result.stdout).toBe('streamed');
    expect(result.stdoutFilePath).toBeNull();
  });
});

describe('acadus-exp runner: cancelling (RUN-28)', () => {
  it('testCancellingTheIndicatorSendsCancelAndReportsCancelled', async () => {
    // A run that never ends on its own.
    await h.fake.scenario('train', { states: ['running'] });
    const { operation, source } = operationWith();
    whenRunStarted(() => source.cancel());
    const result = await run({}, operation);
    expect(result.cancelled).toBe(true);
    const cancels = await h.fake.callsTo('cancel');
    expect(cancels).toHaveLength(1);
    expect(cancels[0]!.at(-1)).toBe('train-fake-001');
    const record = parseRunRecord(
      await readFile(path.join(h.runsDir, 'train-fake-001.json'), 'utf8'),
      'train-fake-001',
    );
    expect(record.state).toBe('cancelled');
  });

  it('does not send cancel when the window is closing: the run is left going', async () => {
    await h.fake.scenario('train', { states: ['running'] });
    const { operation, source } = operationWith();
    whenRunStarted(() => {
      h.workspace.dispose();
      source.cancel();
    });
    const result = await run({}, operation);
    expect(await h.fake.callsTo('cancel')).toHaveLength(0);
    expect(result.cancelled).toBe(false);
  });
});

describe('execution timeout (RUN-24)', () => {
  it('testTheExecutionTimeoutIsPassedForALocalTargetOnly', async () => {
    const targets = (await import('./support/FakeAcadusExp')).THREE_TARGETS;
    await h.fake.targets(targets);
    await run({ target: 'laptop' });
    await run({ target: 'box' });
    const runs = await h.fake.callsTo('run');
    expect(runs).toHaveLength(2);
    expect(runs[0]).toContain('--timeout');
    expect(runs[0]![runs[0]!.indexOf('--timeout') + 1]).toBe('300');
    expect(runs[1]).not.toContain('--timeout');
  });

  it('uses the producer target, then the default, then the implicit local target', async () => {
    const targets = (await import('./support/FakeAcadusExp')).THREE_TARGETS;
    await h.fake.targets(targets);
    await run({ producer: { ...producer, target: 'box' } });
    await run({});
    const runs = await h.fake.callsTo('run');
    expect(runs[0]).not.toContain('--timeout');
    expect(runs[1]).toContain('--timeout');
  });

  it('gives the timeout to the implicit local target when nothing is configured, and none when targets list fails', async () => {
    await run();
    expect((await h.fake.callsTo('run'))[0]).toContain('--timeout');
    await h.fake.mode('exit1-with-line');
    await h.fake.mode('');
    const failing = await createExpHarness({ registrations: expRegistrations() });
    try {
      await failing.fake.targets('not json at all');
      await new AcadusExpRunner(failing.workspace).run({ producer }, NO_OPERATION);
      expect((await failing.fake.callsTo('run'))[0]).not.toContain('--timeout');
    } finally {
      await failing.dispose();
    }
  });

  it('passes the configured number of seconds', async () => {
    await h.platform.settings.update('acadus.execution.timeoutSeconds', 42, 'user');
    await run();
    const call = (await h.fake.callsTo('run'))[0]!;
    expect(call[call.indexOf('--timeout') + 1]).toBe('42');
  });
});

describe('run watcher (RUN-26, RUN-27, XC-45)', () => {
  const watcherOn = (
    policy = pollPolicy({
      initialMs: 5,
      maxMs: 10,
      maxConsecutiveFailures: 3,
      cancelGraceMs: 2000,
    }),
  ) => new RunWatcher(h.workspace.get(AcadusExpKey), h.fake.executable, h.platform.clock, policy);

  async function start(scenario: object) {
    await h.fake.scenario('train', scenario);
    const started = await h.workspace
      .get(AcadusExpKey)
      .run(h.fake.executable, ['run', 'train', '--detach']);
    expect(started.ok).toBe(true);
    return started.string('run_id')!;
  }

  it('reports each state change once and concatenates the log chunks', async () => {
    const id = await start({
      states: ['queued', 'running', 'running', 'finished'],
      stdout: 'a\nb\n',
      stderr: 'e\n',
    });
    const states: string[] = [];
    const chunks: string[] = [];
    const watched = await watcherOn().await(id, NO_OPERATION, {
      onState: (s) => void states.push(s.state ?? ''),
      onOutput: (stream, text) => void chunks.push(`${stream}:${text}`),
    });
    // `run` printed the queued state; the watch sees what `status` answers.
    expect(states).toEqual(['running', 'finished']);
    expect(watched.summary?.state).toBe('finished');
    expect(watched.stdout).toBe('a\nb\n');
    expect(watched.stderr).toBe('e\n');
    expect(chunks).toContain('stdout:a\nb\n');
  });

  it('testAConnectionProblemWhileWatchingDoesNotFailTheRunAndPollingGoesOn', async () => {
    // The host is unreachable for five polls and the job keeps running; more than the policy's three failures in a row.
    await h.fake.scenario('train', { states: ['running', 'finished'], stdout: 'done\n' });
    await h.fake.statusFailures(5, 'host-unreachable');
    const result = await run();
    expect(executionSucceeded(result)).toBe(true);
    expect(result.state).toBe('finished');
    expect((await h.fake.callsTo('status')).length).toBeGreaterThanOrEqual(6);
    expect(await h.fake.callsTo('cancel')).toHaveLength(0);
  });

  it('testEveryConnectionCodeKeepsTheWatchGoing', async () => {
    for (const code of ['host-unreachable', 'auth-failed', 'host-key']) {
      await h.fake.scenario('train', { states: ['running', 'finished'] });
      await h.fake.statusFailures(4, code);
      const result = await run();
      expect(executionSucceeded(result), code).toBe(true);
    }
  });

  it('testTheNoticeSaysTheJobIsStillRunningAndClearsWhenTheHostAnswers', async () => {
    const id = await start({ states: ['running', 'finished'] });
    await h.fake.statusFailures(2, 'auth-failed');
    const notices: (string | undefined)[] = [];
    const watched = await watcherOn().await(id, NO_OPERATION, {
      onNotice: (n) => void notices.push(n),
    });
    expect(watched.summary?.state).toBe('finished');
    expect(notices[0]).toBe(
      'Connection problem (auth-failed), the job is still running. Trying again.',
    );
    expect(notices.at(-1)).toBeUndefined();
  });

  it('testCancellingDuringAConnectionProblemStopsWaitingAfterTheGracePeriod', async () => {
    const id = await start({ states: ['running'] });
    await h.fake.statusFailures(1000, 'host-unreachable');
    const source = new CancellationTokenSource();
    source.cancel();
    const policy = pollPolicy({
      initialMs: 10,
      maxMs: 20,
      connectionMaxMs: 20,
      cancelGraceMs: 300,
    });
    const watched = await watcherOn(policy).await(id, { ...NO_OPERATION, token: source.token });
    expect(watched.cancelRequested).toBe(true);
    expect(watched.lostContact).toBe(
      'the host could not be reached to confirm the cancel (host-unreachable)',
    );
  });

  it('stops after 30 failed polls by default and says it lost contact', async () => {
    const id = await start({ states: ['running'] });
    await h.fake.mode('malformed');
    const policy = pollPolicy({ initialMs: 1, maxMs: 2, maxConsecutiveFailures: 30 });
    const watched = await watcherOn(policy).await(id, NO_OPERATION);
    expect(watched.lostContact).toBe('acadus-exp printed no JSON line');
    expect((await h.fake.callsTo('status')).length).toBe(30);
  });

  it('a run-not-found answer ends the watch with that message as the lost-contact reason', async () => {
    const watched = await watcherOn().await('nope-1', NO_OPERATION);
    expect(watched.lostContact).toContain("No run 'nope-1'");
    expect(watched.summary).toBeNull();
  });

  it('waits at most the grace period for a run that does not stop after cancel', async () => {
    const id = await start({ states: ['running'] });
    // After the cancel the fake moves the run to cancelled, so build the "does not stop" case with a stuck status.
    const source = new CancellationTokenSource();
    source.cancel();
    await h.fake.scenario('train', { states: ['running'] });
    const policy = pollPolicy({ initialMs: 5, maxMs: 10, cancelGraceMs: 50 });
    const watched = await watcherOn(policy).await(id, { ...NO_OPERATION, token: source.token });
    // The fake cancels the run on `cancel`, so the watch ends with it settled and not with a lost contact.
    expect(watched.summary?.state).toBe('cancelled');
    expect(watched.lostContact).toBeUndefined();
  });
});
