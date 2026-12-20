import { describe, expect, it } from 'vitest';
import { FakeProcessRunner, InMemoryFileSystem, ManualClock } from '@acadus/core/testing';
import {
  CARET_REVEAL_MS,
  DEBOUNCE_MS,
  ForwardSyncScheduler,
  INVERSE_QUIET_MS,
  type SchedulerDeps,
  type SyncRequest,
} from '../../../src/pdf/ForwardSyncScheduler';
import { SyncTexCliBackend } from '../../../src/pdf/SyncTexCliBackend';

const VIEW = 'Page:1\nx:100\ny:200\nH:10\n';

function rig(over: Partial<SchedulerDeps> = {}) {
  const clock = new ManualClock();
  const runs: SyncRequest[] = [];
  let lastInverse = Number.NEGATIVE_INFINITY;
  const deps: SchedulerDeps = {
    now: () => clock.now(),
    setTimer: (fn, ms) => clock.setTimer(fn, ms),
    clearTimer: (h) => (h as { dispose(): void }).dispose(),
    enabled: () => true,
    hasVisibleViewer: () => true,
    lastInverseAt: () => lastInverse,
    resolveTarget: () => Promise.resolve({ pdf: '/p/main.pdf', mtime: 1 }),
    run: (req) => {
      runs.push(req);
      return Promise.resolve(true);
    },
    ...over,
  };
  return {
    clock,
    runs,
    scheduler: new ForwardSyncScheduler(deps),
    setInverse: (t: number) => (lastInverse = t),
  };
}

const req = (line: number, isCaret = true): SyncRequest => ({
  texPath: '/p/main.tex',
  line,
  isCaret,
});
const settle = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

describe('ForwardSyncScheduler (MAN-63, XC-41)', () => {
  it('syncs once, 200 ms after the last of a burst of caret moves', async () => {
    const { clock, runs, scheduler } = rig();
    scheduler.notify(req(1));
    await clock.advance(100);
    scheduler.notify(req(2));
    await clock.advance(100);
    scheduler.notify(req(3));
    await clock.advance(DEBOUNCE_MS - 1);
    await settle();
    expect(runs).toHaveLength(0);
    await clock.advance(1);
    await settle();
    expect(runs.map((r) => r.line)).toEqual([3]);
  });

  it('does nothing while no viewer is visible or the setting is off', async () => {
    const a = rig({ hasVisibleViewer: () => false });
    a.scheduler.notify(req(1));
    await a.clock.advance(1000);
    await settle();
    expect(a.runs).toHaveLength(0);
    const b = rig({ enabled: () => false });
    b.scheduler.notify(req(1));
    await b.clock.advance(1000);
    await settle();
    expect(b.runs).toHaveLength(0);
  });

  it('skips a scroll for a line that was just synced at the same PDF version, but not a caret move', async () => {
    const { clock, runs, scheduler } = rig();
    scheduler.notify(req(5));
    await clock.advance(DEBOUNCE_MS);
    await settle();
    await clock.advance(500);
    scheduler.notify(req(5, false));
    await clock.advance(DEBOUNCE_MS);
    await settle();
    expect(runs).toHaveLength(1);
    scheduler.notify(req(5, true));
    await clock.advance(DEBOUNCE_MS);
    await settle();
    expect(runs).toHaveLength(2);
  });

  it('syncs a scroll for a line it has not synced, and again when the PDF changed', async () => {
    let mtime = 1;
    const { clock, runs, scheduler } = rig({
      resolveTarget: () => Promise.resolve({ pdf: '/p/main.pdf', mtime }),
    });
    scheduler.notify(req(5));
    await clock.advance(DEBOUNCE_MS);
    await settle();
    await clock.advance(500);
    scheduler.notify(req(9, false));
    await clock.advance(DEBOUNCE_MS);
    await settle();
    expect(runs.map((r) => r.line)).toEqual([5, 9]);
    mtime = 2;
    await clock.advance(500);
    scheduler.notify(req(9, false));
    await clock.advance(DEBOUNCE_MS);
    await settle();
    expect(runs).toHaveLength(3);
  });

  it('ignores the visible-range change that follows a caret move right away', async () => {
    const { clock, runs, scheduler } = rig();
    scheduler.notify(req(5, true));
    await clock.advance(CARET_REVEAL_MS - 1);
    scheduler.notify(req(5, false));
    await clock.advance(DEBOUNCE_MS);
    await settle();
    expect(runs).toHaveLength(1);
    expect(runs[0]?.isCaret).toBe(true);
  });

  it('stays quiet for a moment after an inverse jump', async () => {
    const { clock, runs, scheduler, setInverse } = rig();
    setInverse(clock.now());
    await clock.advance(INVERSE_QUIET_MS - 1);
    scheduler.notify(req(5));
    await clock.advance(DEBOUNCE_MS);
    await settle();
    expect(runs).toHaveLength(0);
    await clock.advance(10);
    scheduler.notify(req(6));
    await clock.advance(DEBOUNCE_MS);
    await settle();
    expect(runs).toHaveLength(1);
  });

  it('drops a request that a newer one overtook while its target was being resolved', async () => {
    let release: (() => void) | undefined;
    let calls = 0;
    const { clock, runs, scheduler } = rig({
      resolveTarget: () => {
        calls++;
        if (calls === 1)
          return new Promise(
            (resolve) => (release = () => resolve({ pdf: '/p/main.pdf', mtime: 1 })),
          );
        return Promise.resolve({ pdf: '/p/main.pdf', mtime: 1 });
      },
    });
    scheduler.notify(req(1));
    await clock.advance(DEBOUNCE_MS);
    scheduler.notify(req(2));
    release?.();
    await settle();
    await clock.advance(DEBOUNCE_MS);
    await settle();
    expect(runs.map((r) => r.line)).toEqual([2]);
  });

  it('does not sync when there is no PDF for the file', async () => {
    const { clock, runs, scheduler } = rig({ resolveTarget: () => Promise.resolve(undefined) });
    scheduler.notify(req(1));
    await clock.advance(DEBOUNCE_MS);
    await settle();
    expect(runs).toHaveLength(0);
  });

  it('does not remember a line when the lookup moved nothing', async () => {
    let ok = false;
    const runs: SyncRequest[] = [];
    const { clock, scheduler } = rig({
      run: (r) => {
        runs.push(r);
        return Promise.resolve(ok);
      },
    });
    scheduler.notify(req(5));
    await clock.advance(DEBOUNCE_MS);
    await settle();
    ok = true;
    scheduler.notify(req(5, false));
    await clock.advance(1000);
    await clock.advance(DEBOUNCE_MS);
    await settle();
    expect(runs).toHaveLength(2);
  });

  it('a disposed scheduler runs nothing', async () => {
    const { clock, runs, scheduler } = rig();
    scheduler.notify(req(1));
    scheduler.dispose();
    await clock.advance(1000);
    await settle();
    expect(runs).toHaveLength(0);
  });
});

describe('request guards against a fake synctex (XC-41 acceptance)', () => {
  it('scrolling within one source line starts at most one synctex view; a new line starts one after 200 ms', async () => {
    const runner = new FakeProcessRunner().when(['synctex', 'view', '**'], { stdout: VIEW });
    const fs = new InMemoryFileSystem({
      '/p/main.tex': '\\documentclass{a}',
      '/p/main.pdf': '%PDF',
    });
    const backend = new SyncTexCliBackend({ root: '/p', runner, fs });
    const clock = new ManualClock();
    const scheduler = new ForwardSyncScheduler({
      now: () => clock.now(),
      setTimer: (fn, ms) => clock.setTimer(fn, ms),
      clearTimer: (h) => (h as { dispose(): void }).dispose(),
      enabled: () => true,
      hasVisibleViewer: () => true,
      lastInverseAt: () => Number.NEGATIVE_INFINITY,
      resolveTarget: async () => ({
        pdf: '/p/main.pdf',
        mtime: (await fs.stat('/p/main.pdf'))?.mtimeMs ?? 0,
      }),
      run: async (r, t) => (await backend.forward(r.texPath, r.line, t.pdf)) !== undefined,
    });
    const notify = async (line: number, isCaret: boolean): Promise<void> => {
      scheduler.notify({ texPath: '/p/main.tex', line, isCaret });
      await clock.advance(DEBOUNCE_MS);
      await new Promise((r) => setTimeout(r, 5));
      await clock.advance(CARET_REVEAL_MS + 10);
    };
    await notify(10, true);
    await notify(10, false);
    await notify(10, false);
    expect(backend.viewRuns).toBe(1);
    await notify(11, true);
    expect(backend.viewRuns).toBe(2);
  });
});
