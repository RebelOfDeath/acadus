import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CancellationTokenSource, NO_OPERATION, type Operation } from '../../src/contracts';
import {
  ExperimentFormat,
  ExperimentServiceKey,
  isDriverLost,
  isInProgress,
  planSummary,
  pollPolicy,
  schedulerText,
} from '../../src/exp';
import { createExpHarness, type ExpHarness } from './support/harness';
import * as fixtures from './support/ExperimentFixtures';
import { expRegistrations, FAST_POLICY } from './support/setup';

let h: ExpHarness;
beforeEach(async () => {
  h = await createExpHarness({ registrations: expRegistrations() });
});
afterEach(async () => {
  await h.dispose();
});
const service = () => h.workspace.get(ExperimentServiceKey);

function unwrap<T>(
  answer: { ok: boolean } & ({ ok: true; value: T } | { ok: false; error: string }),
): T {
  if (!answer.ok) throw new Error((answer as { error: string }).error);
  return (answer as { value: T }).value;
}

describe('experiment commands (IDX-06)', () => {
  it('testListReadsEveryFileAndKeepsTheProblemsOfAnInvalidOne', async () => {
    await h.fake.experiment('sweep', fixtures.complete());
    await h.fake.experiment('broken', fixtures.invalid());
    const entries = unwrap(await service().list());
    const byId = new Map(entries.map((e) => [e.id, e]));
    const sweep = byId.get('sweep')!;
    expect(sweep.valid).toBe(true);
    expect(sweep.producer).toBe('train');
    expect(sweep.state).toBe('complete');
    expect(sweep.counts!.finished).toBe(4);
    expect(sweep.tests).toEqual([{ idea: fixtures.IDEA, version: 2, kb: null }]);
    const broken = byId.get('broken')!;
    expect(broken.valid).toBe(false);
    expect(broken.problems).toEqual([
      "'params.grid.depth[1]': parameter 'depth': 'x' is not a valid int",
    ]);
    expect(broken.state).toBeNull();
    expect((await h.fake.callsTo('experiment'))[0]).toEqual([
      '-q',
      '--project',
      h.project.dir,
      'experiment',
      'list',
    ]);
  });

  it('testListWithNoExperimentsIsEmptyNotAnError', async () => {
    const answer = await service().list();
    expect(answer).toEqual({ ok: true, value: [] });
  });

  it('testStatusKeepsEveryRunAndItsSlurmFields', async () => {
    await h.fake.experiment('sweep', fixtures.slurm());
    const s = unwrap(await service().status('sweep'));
    expect(s.state).toBe('running');
    expect(s.driverAlive).toBe(true);
    expect(s.driverPid).toBe(4242);
    expect(s.counts.queued).toBe(1);
    expect(s.counts.running).toBe(1);
    const queued = s.runs.find((r) => r.state === 'queued')!;
    expect(queued.jobId).toBe('4711_1');
    expect(schedulerText(queued)).toBe('PENDING (Priority)');
    expect(schedulerText(s.runs.find((r) => r.state === 'running')!)).toBe('RUNNING');
    expect(s.budgetMaxRuns).toBe(10);
    expect(s.budgetMaxHours).toBe(2.5);
    expect(isInProgress(s)).toBe(true);
  });

  it('testStatusOfAnExperimentThatEndedWithFailures', async () => {
    await h.fake.experiment('sweep', fixtures.incompleteWithFailures());
    const s = unwrap(await service().status('sweep'));
    expect(s.state).toBe('incomplete');
    expect(s.stopped).toBe('cancelled');
    expect(ExperimentFormat.problemText(s.counts)).toBe('1 failed, 1 cancelled');
    expect(s.runs.at(-1)!.error).toBe('cancelled before it started');
    expect(isInProgress(s)).toBe(false);
  });

  it('testAnUnknownExperimentFailsWithItsCodeAndTheNamesThatExist', async () => {
    await h.fake.experiment('sweep', fixtures.complete());
    const answer = await service().status('nope');
    expect(answer.ok).toBe(false);
    if (answer.ok) return;
    expect(answer.code).toBe('experiment-not-found');
    expect(answer.error).toContain('sweep');
  });

  it('testAnInvalidExperimentCannotRunAndTheProblemsAreInTheMessage', async () => {
    await h.fake.experiment('broken', fixtures.invalid());
    const answer = await service().dryRun('broken', null);
    expect(answer.ok).toBe(false);
    if (answer.ok) return;
    expect(answer.code).toBe('invalid-experiment');
    expect(answer.error).toBe(
      "experiment 'broken' is invalid: 'params.grid.depth[1]': parameter 'depth': 'x' is not a valid int",
    );
  });

  it('testCompareHasMeanStdAndNullStdForOneRun', async () => {
    await h.fake.experiment('sweep', fixtures.complete());
    const c = unwrap(await service().compare('sweep'));
    expect(c.metrics).toEqual(['acc']);
    const first = c.configurations[0]!.metrics['acc']!;
    expect(first.n).toBe(2);
    expect(ExperimentFormat.meanStd(first)).toBe('0.615 ± 0.007071');
    const second = c.configurations[1]!.metrics['acc']!;
    expect(second.std).toBeNull();
    expect(ExperimentFormat.meanStd(second)).toBe('0.715');
    expect(c.configurations[1]!.runs.failed).toBe(1);
  });

  it('testCompareWithNoFinishedRunsHasNoValues', async () => {
    await h.fake.experiment('sweep', {
      producer: 'train',
      statuses: [],
      compare: fixtures.compareNothingFinished,
    });
    const c = unwrap(await service().compare('sweep'));
    expect(c.configurations[0]!.metrics['acc']!.n).toBe(0);
    expect(ExperimentFormat.meanStd(c.configurations[0]!.metrics['acc'])).toBe('');
  });

  it('compare before anything ran fails with experiment-not-run', async () => {
    await h.fake.experiment('sweep', { producer: 'train', statuses: [] });
    const answer = await service().compare('sweep');
    expect(answer).toMatchObject({ ok: false, code: 'experiment-not-run' });
  });

  it('testDryRunPassesTheTargetAndReadsThePlan', async () => {
    await h.fake.experiment('sweep', {
      producer: 'train',
      statuses: [],
      dry_run: {
        configurations: [{ index: 0 }, { index: 1 }],
        runs: [{ action: 'run' }, { action: 'run' }, { action: 'skip' }, { action: 'deferred' }],
        to_run: 2,
        skipped: 1,
        deferred: 1,
      },
    });
    const plan = unwrap(await service().dryRun('sweep', 'box'));
    expect(plan.configurations).toBe(2);
    expect(plan.runs).toBe(4);
    expect(plan.toRun).toBe(2);
    expect(planSummary(plan)).toBe(
      '4 runs in 2 configurations: 2 to start, 1 already finished at this commit, 1 beyond the budget of one start.',
    );
    const call = (await h.fake.callsTo('experiment'))[0]!;
    expect(call.slice(call.indexOf('experiment'))).toEqual([
      'experiment',
      'run',
      'sweep',
      '--target',
      'box',
      '--dry-run',
    ]);
  });

  it('puts --rerun before --dry-run and leaves a blank target out', async () => {
    await h.fake.experiment('sweep', fixtures.complete());
    await service().dryRun('sweep', '  ', true);
    const call = (await h.fake.callsTo('experiment'))[0]!;
    expect(call.slice(call.indexOf('experiment'))).toEqual([
      'experiment',
      'run',
      'sweep',
      '--rerun',
      '--dry-run',
    ]);
  });

  it('testCancelStopsTheExperiment', async () => {
    await h.fake.experiment('sweep', fixtures.running());
    const r = unwrap(await service().cancel('sweep'));
    expect(r.stopped).toBe('cancelled');
    expect(r.state).toBe('incomplete');
    expect(h.platform.events.payloadsOf('experimentsChanged').at(-1)).toEqual({
      experimentId: 'sweep',
    });
  });

  it('testAggregateWritesTheFile', async () => {
    await h.fake.experiment('sweep', fixtures.complete());
    const r = unwrap(await service().aggregate('sweep'));
    expect(r.configurations).toBe(2);
    expect(r.path).toBe(
      path.join(h.project.dir, '.acadus', 'experiments', 'sweep', 'aggregate.json'),
    );
    const text = await readFile(r.path!, 'utf8');
    const aggregate = JSON.parse(text) as {
      by_id: Record<string, Record<string, { mean: number }>>;
    };
    expect(aggregate.by_id['depth_2_lr_0_1']!['acc']!.mean).toBe(0.615);
  });

  it('exports with the outcome and statement joined to their flags and the fallbacks as options', async () => {
    await h.fake.experiment('sweep', fixtures.complete());
    const exported = unwrap(
      await service().export('sweep', { outcome: 'supports', statement: '-0.3 on the error' }),
    );
    const call = (await h.fake.callsTo('experiment'))[0]!;
    expect(call.slice(call.indexOf('experiment'))).toEqual([
      'experiment',
      'export',
      'sweep',
      '--outcome=supports',
      '--statement=-0.3 on the error',
    ]);
    expect(exported.runFormat).toBe('acadus-run/2');
    expect(exported.runs).toBe(2);
    expect(exported.argv.slice(0, 4)).toEqual(['acadus-kb', 'ideation', 'result', 'add']);
    expect(exported.bundle).toBe(
      path.join(h.project.dir, '.acadus', 'exports', 'sweep', 'bundle.json'),
    );

    await service().export('sweep', { omitExperiment: true, runFormatV1: true });
    const second = (await h.fake.callsTo('experiment'))[1]!;
    expect(second.slice(second.indexOf('experiment'))).toEqual([
      'experiment',
      'export',
      'sweep',
      '--omit-experiment',
      '--run-format',
      'acadus-run/1',
    ]);
  });

  it('an export that acadus-exp refuses carries its reason and code', async () => {
    await h.fake.experiment('sweep', {
      producer: 'train',
      statuses: [fixtures.completeStatus],
      export_failure: {
        reason: 'experiment has 2 planned runs that did not finish',
        code: 'experiment-incomplete',
      },
    });
    expect(await service().export('sweep', {})).toEqual({
      ok: false,
      error: 'experiment has 2 planned runs that did not finish',
      code: 'experiment-incomplete',
    });
  });

  it('testAMissingAcadusExpIsReportedWithItsCode', async () => {
    await h.platform.settings.update(
      'acadus.runner.acadusExpExecutable',
      path.join(h.fake.dir, 'no-such-acadus-exp'),
      'workspace',
    );
    const answer = await service().list();
    expect(answer.ok).toBe(false);
    if (answer.ok) return;
    expect(answer.code).toBe('acadus-exp-missing');
    expect(
      answer.error.startsWith('acadus-exp is not installed. acadus-exp is the selected runner'),
    ).toBe(true);
  });

  it('a broken acadus-exp is an error with no code, not a crash', async () => {
    await h.fake.mode('malformed');
    expect(await service().list()).toEqual({
      ok: false,
      error: 'acadus-exp printed no JSON line',
      code: null,
    });
  });

  it('a configured executable that cannot start is reported as missing', async () => {
    // A file that exists and is executable by name but cannot run: a directory-less shebang target.
    const broken = path.join(h.fake.dir, 'broken-exp');
    await (await import('node:fs/promises')).writeFile(broken, '#!/nonexistent/interpreter\n');
    await (await import('node:fs/promises')).chmod(broken, 0o755);
    await h.platform.settings.update('acadus.runner.acadusExpExecutable', broken, 'workspace');
    const answer = await service().list();
    expect(answer).toMatchObject({ ok: false, code: 'acadus-exp-missing' });
  });
});

describe('following a running experiment (IDX-10)', () => {
  it('testStartDetachesAndTheBackgroundTaskFollowsUntilTheExperimentIsOver', async () => {
    await h.fake.experiment('sweep', fixtures.running());
    const started = await service().start('sweep', 'box');
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    expect(started.value.state).toBe('running');
    const run = (await h.fake.callsTo('experiment'))[0]!;
    expect(run.slice(run.indexOf('experiment'))).toEqual([
      'experiment',
      'run',
      'sweep',
      '--target',
      'box',
      '--detach',
    ]);
    expect(service().isFollowed('sweep')).toBe(true);
    await service().whenIdle();
    const polls = (await h.fake.callsTo('experiment')).filter((c) => c.includes('status')).length;
    expect(polls).toBeGreaterThanOrEqual(2);
    expect(service().isFollowed('sweep')).toBe(false);
    expect(h.platform.prompts.progress[0]!.options).toEqual({
      title: 'Acadus: experiment sweep',
      cancellable: true,
    });
    expect(h.platform.prompts.progress[0]!.reports.map((r) => r.message)).toContain(
      'Experiment sweep: 4/4 runs ended',
    );
  });

  it('a second follow of the same experiment is a no-op', async () => {
    await h.fake.experiment('sweep', fixtures.running());
    service().follow('sweep');
    service().follow('sweep');
    await service().whenIdle();
    expect(h.platform.prompts.progress).toHaveLength(1);
  });

  it('a failed start follows nothing', async () => {
    await h.fake.experiment('broken', fixtures.invalid());
    expect((await service().start('broken', null)).ok).toBe(false);
    expect(h.platform.prompts.progress).toHaveLength(0);
  });

  it('testFollowingReportsEachChangeAndStopsWhenTheDriverIsDone', async () => {
    await h.fake.experiment('sweep', fixtures.running());
    const seen: string[] = [];
    const last = await service().followToEnd(
      'sweep',
      NO_OPERATION,
      (s) => void seen.push(`${s.state}:${s.counts.finished}`),
    );
    expect(last!.state).toBe('complete');
    expect(seen).toEqual(['running:2', 'complete:4']);
  });

  it('testFollowingKeepsAskingThroughConnectionProblemsAndGivesUpOnOtherFailures', async () => {
    await h.fake.experiment('sweep', fixtures.running());
    await h.fake.statusFailures(5, 'host-unreachable');
    // maxConsecutiveFailures is 3 in tests: five connection failures in a row did not end the watch.
    const last = await service().followToEnd('sweep', NO_OPERATION);
    expect(last!.state).toBe('complete');

    await h.fake.statusFailures(5, 'driver-failed');
    expect(await service().followToEnd('sweep', NO_OPERATION)).toBeUndefined();
  });

  it('shows the connection problem as the detail and keeps the experiment going', async () => {
    await h.fake.experiment('sweep', fixtures.complete());
    await h.fake.statusFailures(2, 'auth-failed');
    const reports: { message?: string; detail?: string }[] = [];
    const operation: Operation = {
      ...NO_OPERATION,
      progress: { report: (step) => void reports.push(step) },
    };
    const last = await service().followToEnd('sweep', operation);
    expect(last!.state).toBe('complete');
    expect(
      reports.some(
        (r) =>
          r.detail ===
          'Connection problem (auth-failed), the experiment is still running. Trying again.',
      ),
    ).toBe(true);
  });

  it('testADriverLostExperimentEndsTheFollow', async () => {
    await h.fake.experiment('sweep', fixtures.driverLost());
    const last = (await service().followToEnd('sweep', NO_OPERATION))!;
    expect(isDriverLost(last)).toBe(true);
    expect(last.state).toBe('incomplete');
    expect(ExperimentFormat.summaryLine(last, null)).toBe(
      'incomplete: 1/4 runs ended, 1 in progress, the driver died; its runs may still be going, target local',
    );
  });

  it('cancelling sends experiment cancel once and keeps following until the experiment is over', async () => {
    await h.fake.experiment('sweep', fixtures.running());
    const source = new CancellationTokenSource();
    source.cancel();
    const last = await service().followToEnd('sweep', { ...NO_OPERATION, token: source.token });
    const cancels = (await h.fake.callsTo('experiment')).filter((c) => c.includes('cancel'));
    expect(cancels).toHaveLength(1);
    expect(last!.state).toBe('complete');
  });

  it('closing the window leaves the driver running and does not cancel the experiment', async () => {
    await h.fake.experiment('sweep', fixtures.slurm());
    const source = new CancellationTokenSource();
    const operation: Operation = { ...NO_OPERATION, token: source.token };
    // Close the window once the first status was asked, so there is a state to return.
    const timer = setInterval(() => {
      void h.fake.callsTo('experiment').then((calls) => {
        if (calls.some((c) => c.includes('status'))) {
          clearInterval(timer);
          h.workspace.dispose();
          source.cancel();
        }
      });
    }, 10);
    const last = await service().followToEnd('sweep', operation);
    clearInterval(timer);
    expect(last?.state).toBe('running');
    expect((await h.fake.callsTo('experiment')).filter((c) => c.includes('cancel'))).toHaveLength(
      0,
    );
  });

  it('pressing Cancel on the progress of a followed experiment cancels it', async () => {
    await h.fake.experiment('sweep', fixtures.running());
    service().follow('sweep');
    const timer = setInterval(() => {
      const record = h.platform.prompts.progress[0];
      if (record !== undefined) {
        clearInterval(timer);
        record.cancel();
      }
    }, 2);
    await service().whenIdle();
    clearInterval(timer);
    expect((await h.fake.callsTo('experiment')).filter((c) => c.includes('cancel'))).toHaveLength(
      1,
    );
  });

  it('gives up after the policy number of plain failures even when polls were slow', async () => {
    const slow = await createExpHarness({
      registrations: expRegistrations(pollPolicy({ ...FAST_POLICY, maxConsecutiveFailures: 2 })),
    });
    try {
      await slow.fake.mode('malformed');
      expect(
        await slow.workspace.get(ExperimentServiceKey).followToEnd('sweep', NO_OPERATION),
      ).toBeUndefined();
      expect(
        (await slow.fake.callsTo('experiment')).filter((c) => c.includes('status')),
      ).toHaveLength(2);
    } finally {
      await slow.dispose();
    }
  });
});

describe('experiments left in flight (IDX-11, DSK-16)', () => {
  const stateFile = (id: string, text: string) =>
    h.write(`.acadus/experiments/${id}.state.json`, text);

  it('testAnExperimentLeftInFlightIsFoundAgainFromItsStateFile', async () => {
    await h.fake.experiment('sweep', fixtures.running());
    await h.fake.experiment('done', fixtures.complete());
    await stateFile(
      'sweep',
      '{"invocation": {"state": "running", "ended_at": null}, "items": [{"state": "running"}]}',
    );
    await stateFile(
      'done',
      '{"invocation": {"state": "done", "ended_at": "2026-10-31T12:05:00.000Z"}, "items": [{"state": "finished"}]}',
    );
    await stateFile('odd', 'not json');
    await stateFile('arr', '[1, 2]');
    expect(await service().experimentsInFlight()).toEqual(['sweep']);
    expect(await service().resumeInFlight(false)).toEqual(['sweep']);
    expect(await h.fake.calls()).toHaveLength(0);
  });

  it('a driver that is open or an item that is queued or running both count', async () => {
    await stateFile('a', '{"invocation": {"state": "running"}}');
    await stateFile(
      'b',
      '{"invocation": {"state": "done", "ended_at": "x"}, "items": [{"state": "queued"}]}',
    );
    await stateFile(
      'c',
      '{"invocation": {"state": "running", "ended_at": "x"}, "items": [{"state": "failed"}, 7]}',
    );
    await stateFile('d', '{"items": [{"state": "pending"}]}');
    await stateFile('e', '{}');
    expect(await service().experimentsInFlight()).toEqual(['a', 'b']);
  });

  it('starts one progress task per experiment nobody follows', async () => {
    await h.fake.experiment('sweep', fixtures.complete());
    await stateFile(
      'sweep',
      '{"invocation": {"state": "running"}, "items": [{"state": "running"}]}',
    );
    service().follow('sweep');
    expect(await service().resumeInFlight(true)).toEqual([]);
    await service().whenIdle();
    expect(h.platform.prompts.progress).toHaveLength(1);

    expect(await service().resumeInFlight(true)).toEqual(['sweep']);
    await service().whenIdle();
    expect(h.platform.prompts.progress).toHaveLength(2);
  });

  it('testNothingIsResumedWithTheBuiltInRunner', async () => {
    await stateFile(
      'sweep',
      '{"invocation": {"state": "running"}, "items": [{"state": "running"}]}',
    );
    await h.platform.settings.update('acadus.runner.kind', 'built-in', 'workspace');
    expect(await service().resumeInFlight(false)).toEqual([]);
    expect(await h.fake.calls()).toHaveLength(0);
  });

  it('no experiments folder means nothing to resume and no process', async () => {
    expect(await service().experimentsInFlight()).toEqual([]);
    expect(await service().resumeInFlight(true)).toEqual([]);
    expect(await h.fake.calls()).toHaveLength(0);
  });
});
