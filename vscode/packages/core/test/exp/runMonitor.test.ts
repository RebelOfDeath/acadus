import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CancellationTokenSource, NO_OPERATION } from '../../src/contracts';
import type { Operation } from '../../src/contracts';
import { AcadusExpKey, extraStatus, RunMonitorKey, type ResumedRunEnd } from '../../src/exp';
import { createExpHarness, type ExpHarness } from './support/harness';
import { expRegistrations } from './support/setup';

let h: ExpHarness;
beforeEach(async () => {
  h = await createExpHarness({ registrations: expRegistrations() });
});
afterEach(async () => {
  await h.dispose();
});
const monitor = () => h.workspace.get(RunMonitorKey);

async function startRun(producer: string, scenario: object): Promise<string> {
  await h.fake.scenario(producer, scenario);
  const started = await h.workspace
    .get(AcadusExpKey)
    .run(h.fake.executable, ['run', producer, '--detach']);
  expect(started.failureMessage()).toBeDefined();
  expect(started.ok).toBe(true);
  return started.string('run_id')!;
}

describe('runs that outlive the editor (RUN-32, XC-49, DSK-11)', () => {
  it('testWithNoJobFilesNothingIsAskedOfAcadusExp', async () => {
    expect(await monitor().hasJobFiles()).toBe(false);
    expect(await monitor().resumeInFlight(false)).toEqual([]);
    expect(await h.fake.calls()).toHaveLength(0);
  });

  it('an empty jobs folder, a folder of other files and a missing one all mean no job', async () => {
    await h.write('.acadus/jobs/readme.txt', 'x');
    await h.write('.acadus/jobs/train.lock', '');
    expect(await monitor().hasJobFiles()).toBe(false);
    await h.write('.acadus/jobs/run-1.json', '{}');
    expect(await monitor().hasJobFiles()).toBe(true);
  });

  it('testARunLeftInFlightIsFoundAgainOnProjectOpen', async () => {
    const running = await startRun('train', { states: ['running', 'running', 'finished'] });
    const queued = await startRun('eval', { states: ['queued', 'running', 'finished'] });
    // A run that already ended has no job file and is not resumed.
    const ended = await startRun('prep', { states: ['finished'] });
    expect(await monitor().hasJobFiles()).toBe(true);

    const resumed = await monitor().resumeInFlight(false);

    expect(new Set(resumed.map((s) => s.runId))).toEqual(new Set([running, queued]));
    expect(resumed.map((s) => s.runId)).not.toContain(ended);
    expect(new Set(resumed.map((s) => s.state))).toEqual(new Set(['running', 'queued']));
    // One call, `runs --active`: acadus-exp's own list of what is in flight, which it finalizes first.
    const calls = await h.fake.callsTo('runs');
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('--active');
    expect(calls[0]).toContain('--limit');
    expect(await h.fake.callsTo('status')).toHaveLength(0);
  });

  it('testARunSomeoneIsAlreadyFollowingIsNotResumedTwice', async () => {
    const id = await startRun('train', { states: ['running', 'finished'] });
    expect(monitor().track(id)).toBe(true);
    expect(await monitor().resumeInFlight(false)).toEqual([]);
    expect(monitor().track(id)).toBe(false);
    expect(monitor().isTracked(id)).toBe(true);
    monitor().untrack(id);
    expect((await monitor().resumeInFlight(false)).map((s) => s.runId)).toEqual([id]);
  });

  it('testNothingIsResumedWithTheBuiltInRunner', async () => {
    await startRun('train', { states: ['running', 'finished'] });
    const before = (await h.fake.calls()).length;
    await h.platform.settings.update('acadus.runner.kind', 'built-in', 'workspace');
    expect(await monitor().resumeInFlight(false)).toEqual([]);
    expect((await h.fake.calls()).length).toBe(before);
  });

  it('testNothingIsResumedWhenAcadusExpIsMissing', async () => {
    await startRun('train', { states: ['running', 'finished'] });
    await h.platform.settings.update(
      'acadus.runner.acadusExpExecutable',
      path.join(h.fake.dir, 'gone'),
      'workspace',
    );
    expect(await monitor().resumeInFlight(false)).toEqual([]);
  });

  it('testAnOlderAcadusExpWithoutRunsActiveIsAskedForStatusInstead', async () => {
    const id = await startRun('train', { states: ['running', 'finished'] });
    await h.fake.withoutRunsActive();
    const resumed = await monitor().resumeInFlight(false);
    expect(resumed.map((s) => s.runId)).toEqual([id]);
    expect(await h.fake.callsTo('runs')).toHaveLength(1);
    // `status` with no run is the fallback.
    expect((await h.fake.callsTo('status')).filter((c) => c.at(-1) === 'status')).toHaveLength(1);
  });

  it('a lost run is not resumed and an unreadable answer resumes nothing', async () => {
    await startRun('train', { states: ['running', 'lost'] });
    // Walk the run to `lost` through status.
    await h.workspace.get(AcadusExpKey).run(h.fake.executable, ['status', 'train-fake-001']);
    await h.workspace.get(AcadusExpKey).run(h.fake.executable, ['status', 'train-fake-001']);
    expect(await monitor().resumeInFlight(false)).toEqual([]);
    await h.fake.mode('malformed');
    expect(await monitor().resumeInFlight(false)).toEqual([]);
  });

  it('starts one progress task per resumed run, titled with the run and its state, and follows it to the end', async () => {
    const id = await startRun('train', {
      states: ['running', 'running', 'finished'],
      stdout: 'done\n',
    });
    const ends: ResumedRunEnd[] = [];
    monitor().onResumedRunEnded((end) => void ends.push(end));

    const resumed = await monitor().resumeInFlight(true);
    await monitor().whenIdle();

    expect(resumed.map((s) => s.runId)).toEqual([id]);
    expect(h.platform.prompts.progress).toHaveLength(1);
    expect(h.platform.prompts.progress[0]!.options).toEqual({
      title: `Acadus: run ${id} (running)`,
      cancellable: true,
    });
    expect(h.platform.prompts.progress[0]!.reports[0]).toEqual({ message: `Run ${id}` });
    expect(
      h.platform.prompts.progress[0]!.reports.some((r) => r.message === `Run ${id}: finished`),
    ).toBe(true);
    expect(ends).toHaveLength(1);
    expect(ends[0]!.summary.state).toBe('finished');
    expect(ends[0]!.lostContact).toBeUndefined();
    expect(monitor().isTracked(id)).toBe(false);
    expect(h.platform.events.payloadsOf('runFinished')[0]).toMatchObject({
      runId: id,
      state: 'finished',
    });
  });

  it('testFollowingAResumedRunToItsEnd', async () => {
    const id = await startRun('train', {
      states: ['running', 'running', 'finished'],
      stdout: 'done\n',
    });
    const watched = (await monitor().followToEnd(id, NO_OPERATION))!;
    expect(watched.summary?.state).toBe('finished');
    expect(watched.stdout).toBe('done\n');
    expect(await monitor().hasActiveRecords()).toBe(false);
    // The job file is gone once the run is final, so the next open has nothing to resume.
    expect(await monitor().hasJobFiles()).toBe(false);
  });

  it('testCancellingAResumedRunFromTheTaskView', async () => {
    const id = await startRun('train', { states: ['running'] });
    const source = new CancellationTokenSource();
    const operation: Operation = { ...NO_OPERATION, token: source.token };
    setTimeout(() => source.cancel(), 200);
    const watched = (await monitor().followToEnd(id, operation))!;
    expect(watched.summary?.state).toBe('cancelled');
    expect(watched.cancelRequested).toBe(true);
    expect(await h.fake.callsTo('cancel')).toHaveLength(1);
  });

  it('cancelling the progress task of a resumed run cancels the run', async () => {
    const id = await startRun('train', { states: ['running'] });
    await monitor().resumeInFlight(true);
    const timer = setInterval(() => {
      const record = h.platform.prompts.progress[0];
      if (record !== undefined) {
        clearInterval(timer);
        record.cancel();
      }
    }, 5);
    await monitor().whenIdle();
    clearInterval(timer);
    expect(await h.fake.callsTo('cancel')).toHaveLength(1);
    expect(monitor().isTracked(id)).toBe(false);
  });

  it('closing the window while a resumed run is followed leaves the run going', async () => {
    await startRun('train', { states: ['running'] });
    await monitor().resumeInFlight(true);
    const task = monitor().whenIdle();
    // Close the window once the run has been asked about, so the watch is really in its loop.
    const timer = setInterval(() => {
      void h.fake.callsTo('status').then((calls) => {
        const record = h.platform.prompts.progress[0];
        if (calls.length > 0 && record !== undefined) {
          clearInterval(timer);
          h.workspace.dispose();
          record.cancel();
        }
      });
    }, 10);
    await task;
    clearInterval(timer);
    expect(await h.fake.callsTo('cancel')).toHaveLength(0);
  });

  it('a followed run without acadus-exp ends the task with nothing to report', async () => {
    await h.platform.settings.update(
      'acadus.runner.acadusExpExecutable',
      path.join(h.fake.dir, 'gone'),
      'workspace',
    );
    expect(await monitor().followToEnd('x-1', NO_OPERATION)).toBeUndefined();
  });
});

describe('cancel and refresh from the Runs view (RUN-34)', () => {
  it('testCancelFromTheRunsTabStopsARunAndIsSafeTwice', async () => {
    const id = await startRun('train', { states: ['running'] });
    expect(await monitor().hasActiveRecords()).toBe(true);
    const first = await monitor().cancel(id);
    const second = await monitor().cancel(id);
    expect(first?.state).toBe('cancelled');
    expect(second?.state).toBe('cancelled');
    expect(await monitor().hasActiveRecords()).toBe(false);
  });

  it('testRefreshStatusFinalizesARunThatEnded', async () => {
    const id = await startRun('train', { states: ['running', 'finished'] });
    const summary = await monitor().refresh(id);
    expect(summary?.state).toBe('finished');
    expect(summary?.exitCode).toBe(0);
    expect(h.platform.events.names).toContain('runsChanged');
  });

  it('testRefreshOfAnUnknownRunGivesNothing', async () => {
    expect(await monitor().refresh('nope-2026')).toBeUndefined();
    expect(await monitor().cancel('nope-2026')).toBeUndefined();
  });

  it('testTheTabSeesSchedulerKeysItDoesNotKnow', async () => {
    const id = await startRun('train', {
      states: ['queued'],
      slurm_state: 'PENDING',
      pending_reason: 'Priority',
    });
    const summary = (await monitor().refresh(id))!;
    expect(extraStatus(summary.raw)).toBe('slurm state: PENDING, pending reason: Priority');
  });

  it('hasActiveRecords reads the record files without starting a process', async () => {
    await h.write(
      '.acadus/runs/a-1.json',
      JSON.stringify({
        schema_version: 2,
        run_id: 'a-1',
        producer_id: 'a',
        runner: 'acadus-exp',
        state: 'running',
        state_history: [],
        timestamp: '2026-10-31T10:00:00.000Z',
      }),
    );
    expect(await monitor().hasActiveRecords()).toBe(true);
    await h.write(
      '.acadus/runs/a-1.json',
      JSON.stringify({
        schema_version: 2,
        run_id: 'a-1',
        producer_id: 'a',
        runner: 'acadus-exp',
        state: 'finished',
        state_history: [],
        exit_code: 0,
        timestamp: '2026-10-31T10:00:00.000Z',
      }),
    );
    await h.write('.acadus/runs/b-1.json', '');
    await h.write('.acadus/runs/c-1.json', 'not json');
    expect(await monitor().hasActiveRecords()).toBe(false);
    expect(await h.fake.calls()).toHaveLength(0);
  });
});

describe('resuming everything on activation (XC-49)', () => {
  it('starts a progress task for a run and for an experiment left in flight, and nothing for a clean folder', async () => {
    const { resumeInFlightWork } = await import('../../src/exp');
    expect(await resumeInFlightWork(h.workspace)).toEqual({ runs: [], experiments: [] });
    expect(await h.fake.calls()).toHaveLength(0);

    const id = await startRun('train', { states: ['running', 'finished'] });
    await h.fake.experiment('sweep', (await import('./support/ExperimentFixtures')).running());
    await h.write(
      '.acadus/experiments/sweep.state.json',
      '{"invocation": {"state": "running"}, "items": [{"state": "running"}]}',
    );
    const resumed = await resumeInFlightWork(h.workspace);
    expect(resumed.runs.map((s) => s.runId)).toEqual([id]);
    expect(resumed.experiments).toEqual(['sweep']);
    await monitor().whenIdle();
    await h.workspace.get((await import('../../src/exp')).ExperimentServiceKey).whenIdle();
    expect(h.platform.prompts.progress.map((p) => p.options.title).sort()).toEqual([
      'Acadus: experiment sweep',
      `Acadus: run ${id} (running)`,
    ]);
  });

  it('resumes nothing with the built-in runner', async () => {
    const { resumeInFlightWork } = await import('../../src/exp');
    await startRun('train', { states: ['running', 'finished'] });
    await h.write('.acadus/experiments/sweep.state.json', '{"items": [{"state": "running"}]}');
    await h.platform.settings.update('acadus.runner.kind', 'built-in', 'workspace');
    const before = (await h.fake.calls()).length;
    expect(await resumeInFlightWork(h.workspace)).toEqual({ runs: [], experiments: [] });
    expect((await h.fake.calls()).length).toBe(before);
  });
});
