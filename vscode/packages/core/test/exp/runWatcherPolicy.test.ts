import { describe, expect, it } from 'vitest';
import { CancellationTokenSource, NO_OPERATION } from '../../src/contracts';
import {
  type AcadusExp,
  DEFAULT_POLL_POLICY,
  ExpResult,
  nextDelay,
  pollPolicy,
  RunWatcher,
  type Watched,
} from '../../src/exp';
import type { JsonValue } from '../../src/model/json';
import { ManualClock } from '../../src/testing';

/** The poll policy and the watcher over virtual time (XC-45, RUN-26, RUN-27): no process, no waiting. */

describe('the back-off of the poll policy (XC-45)', () => {
  it('starts at 500 ms, grows by 1.6 and stops at 5 s', () => {
    const delays = [500];
    for (let i = 0; i < 8; i++) delays.push(nextDelay(DEFAULT_POLL_POLICY, delays.at(-1)!));
    expect(delays).toEqual([500, 800, 1280, 2048, 3276, 5000, 5000, 5000, 5000]);
  });

  it('while the host cannot be reached the cap is 30 s', () => {
    const delays = [500];
    for (let i = 0; i < 12; i++) delays.push(nextDelay(DEFAULT_POLL_POLICY, delays.at(-1)!, true));
    expect(delays).toEqual([
      500, 800, 1280, 2048, 3276, 5241, 8385, 13416, 21465, 30000, 30000, 30000, 30000,
    ]);
  });

  it('never goes below the initial delay and never above the larger cap', () => {
    const policy = pollPolicy({ initialMs: 10, maxMs: 50, connectionMaxMs: 20 });
    expect(nextDelay(policy, 0)).toBe(10);
    expect(nextDelay(policy, 1000)).toBe(50);
    // The connection cap never lowers the ordinary cap.
    expect(nextDelay(policy, 1000, true)).toBe(50);
  });

  it('has the documented limits', () => {
    expect(DEFAULT_POLL_POLICY).toMatchObject({
      initialMs: 500,
      maxMs: 5000,
      factor: 1.6,
      maxConsecutiveFailures: 30,
      connectionMaxMs: 30000,
      cancelGraceMs: 90000,
    });
  });
});

type Answer = Record<string, JsonValue> | { fail: string; code?: string } | 'nothing';

/** An `AcadusExp` that answers `status` from a script, `logs` with nothing, and records every call with its virtual time. */
function scripted(clock: ManualClock, statuses: (n: number) => Answer) {
  const calls: { args: string[]; at: number }[] = [];
  let statusCalls = 0;
  const cli: AcadusExp = {
    detect: () => Promise.resolve([]),
    resolve: () => Promise.resolve(undefined),
    version: () => Promise.resolve(undefined),
    run(_executable, args) {
      calls.push({ args: [...args], at: clock.now() });
      if (args[0] === 'logs') {
        return Promise.resolve(
          new ExpResult(0, { status: 'success', text: '', next_offset: 0 }, '', ''),
        );
      }
      if (args[0] === 'cancel') {
        return Promise.resolve(
          new ExpResult(0, { status: 'success', state: 'cancelled', run_id: 'r1' }, '', ''),
        );
      }
      const answer = statuses(statusCalls++);
      if (answer === 'nothing') return Promise.resolve(new ExpResult(0, null, '', ''));
      if ('fail' in answer) {
        return Promise.resolve(
          new ExpResult(
            1,
            {
              status: 'failure',
              reason: answer.fail,
              ...(answer.code ? { code: answer.code } : {}),
            },
            '',
            '',
          ),
        );
      }
      return Promise.resolve(
        new ExpResult(0, { status: 'success', run_id: 'r1', ...answer }, '', ''),
      );
    },
  };
  return {
    cli,
    calls,
    statusTimes: () => calls.filter((c) => c.args[0] === 'status').map((c) => c.at),
  };
}

/** Moves the clock in small steps until `done`, letting promises settle between steps. */
async function drive(clock: ManualClock, promise: Promise<unknown>, stepMs = 25): Promise<void> {
  let settled = false;
  void promise.then(
    () => (settled = true),
    () => (settled = true),
  );
  for (let i = 0; i < 400_000 && !settled; i++) {
    await new Promise((resolve) => setImmediate(resolve));
    await clock.advance(stepMs);
  }
  expect(settled).toBe(true);
}

describe('the run watcher over virtual time (XC-45)', () => {
  it('asks again after 500, 800, 1280, 2048 and 3276 ms and then every 5 s', async () => {
    const clock = new ManualClock();
    const t0 = clock.now();
    const s = scripted(clock, (n) => ({ state: n < 7 ? 'running' : 'finished' }));
    const watcher = new RunWatcher(s.cli, 'x', clock, DEFAULT_POLL_POLICY);
    const done = watcher.await('r1', NO_OPERATION);
    await drive(clock, done, 1);
    const gaps = s.statusTimes().map((t, i, all) => (i === 0 ? t - t0 : t - all[i - 1]!));
    expect(gaps).toEqual([0, 500, 800, 1280, 2048, 3276, 5000, 5000]);
    expect((await done).summary?.state).toBe('finished');
  });

  it('a fake that answers host-unreachable for 40 polls and then finished keeps polling without a failure', async () => {
    const clock = new ManualClock();
    const s = scripted(clock, (n): Answer =>
      n < 40 ? { fail: 'cannot reach the host', code: 'host-unreachable' } : { state: 'finished' },
    );
    const notices: (string | undefined)[] = [];
    const watcher = new RunWatcher(s.cli, 'x', clock, DEFAULT_POLL_POLICY);
    const done = watcher.await('r1', NO_OPERATION, { onNotice: (n) => void notices.push(n) });
    await drive(clock, done, 250);
    const watched: Watched = await done;
    expect(watched.summary?.state).toBe('finished');
    expect(watched.lostContact).toBeUndefined();
    expect(s.statusTimes()).toHaveLength(41);
    expect(notices.filter((n) => n !== undefined)).toHaveLength(40);
    expect(notices.at(-1)).toBeUndefined();
    // After the cap is reached the polls are 30 s apart.
    const times = s.statusTimes();
    expect(times.at(-1)! - times.at(-2)!).toBe(30_000);
  });

  it('30 plain failures give up with the failure message and leave the run alone', async () => {
    const clock = new ManualClock();
    const s = scripted(clock, () => 'nothing');
    const watcher = new RunWatcher(s.cli, 'x', clock, DEFAULT_POLL_POLICY);
    const done = watcher.await('r1', NO_OPERATION);
    await drive(clock, done, 250);
    const watched = await done;
    expect(watched.lostContact).toBe('acadus-exp printed no JSON line');
    expect(s.statusTimes()).toHaveLength(30);
    expect(s.calls.some((c) => c.args[0] === 'cancel')).toBe(false);
  });

  it('a success between failures resets the count', async () => {
    const clock = new ManualClock();
    const s = scripted(clock, (n) => {
      if (n === 29) return { state: 'running' };
      if (n < 59) return 'nothing';
      return { state: 'finished' };
    });
    const watcher = new RunWatcher(s.cli, 'x', clock, DEFAULT_POLL_POLICY);
    const done = watcher.await('r1', NO_OPERATION);
    await drive(clock, done, 250);
    expect((await done).summary?.state).toBe('finished');
    expect(s.statusTimes()).toHaveLength(60);
  });

  it('sends cancel once, keeps asking, and stops 90 s after a cancel that the run does not follow', async () => {
    const clock = new ManualClock();
    const s = scripted(clock, () => ({ state: 'running' }));
    const source = new CancellationTokenSource();
    const watcher = new RunWatcher(s.cli, 'x', clock, DEFAULT_POLL_POLICY);
    const done = watcher.await('r1', { ...NO_OPERATION, token: source.token });
    await new Promise((resolve) => setImmediate(resolve));
    await clock.advance(1200);
    const before = clock.now();
    source.cancel();
    await drive(clock, done, 250);
    const watched = await done;
    expect(watched.cancelRequested).toBe(true);
    expect(watched.lostContact).toBe('the run did not stop after it was asked to cancel');
    expect(s.calls.filter((c) => c.args[0] === 'cancel')).toHaveLength(1);
    const cancelAt = s.calls.find((c) => c.args[0] === 'cancel')!.at;
    expect(cancelAt - before).toBeLessThan(5000);
    expect(clock.now() - cancelAt).toBeGreaterThan(90_000);
    expect(clock.now() - cancelAt).toBeLessThan(100_000);
  });

  it('a cancel is noticed at once during a sleep, not at the end of it', async () => {
    const clock = new ManualClock();
    const s = scripted(clock, () => ({ state: 'running' }));
    const source = new CancellationTokenSource();
    const watcher = new RunWatcher(s.cli, 'x', clock, DEFAULT_POLL_POLICY);
    const done = watcher.await('r1', { ...NO_OPERATION, token: source.token });
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    const start = clock.now();
    source.cancel();
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    expect(s.calls.filter((c) => c.args[0] === 'cancel')).toHaveLength(1);
    expect(clock.now()).toBe(start);
    void done;
  });
});
