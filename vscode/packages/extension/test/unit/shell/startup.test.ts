import { describe, expect, it } from 'vitest';
import {
  ProvenanceGraphServiceKey,
  StalenessDetectorKey,
  type AcadusWorkspace,
} from '@acadus/core';
import { createTestWorkspace, RecordingLogger } from '@acadus/core/testing';
import type { AcadusShell } from '../../../src/shell/AcadusShell';
import { StartupRunner, type StartupTask, STARTUP_TASKS } from '../../../src/shell/startup';

type Listener = (change: { added: AcadusWorkspace[]; removed: AcadusWorkspace[] }) => void;

function fakeShell(initial: AcadusWorkspace[]) {
  const log = new RecordingLogger();
  const listeners: Listener[] = [];
  const tracked = [...initial];
  const shell = {
    log,
    workspaces: {
      list: () => tracked,
      onDidChange: (listener: Listener) => {
        listeners.push(listener);
        return { dispose: () => listeners.splice(listeners.indexOf(listener), 1) };
      },
    },
  } as unknown as AcadusShell;
  return {
    shell,
    log,
    add(workspace: AcadusWorkspace) {
      tracked.push(workspace);
      for (const listener of listeners) listener({ added: [workspace], removed: [] });
    },
  };
}

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 5));

describe('StartupRunner', () => {
  it('runs the steps in order for each tracked folder, after start returns', async () => {
    const { workspace } = createTestWorkspace({ root: '/a' });
    const { shell } = fakeShell([workspace]);
    const order: string[] = [];
    const tasks: StartupTask[] = [
      { name: 'one', run: async () => void order.push('one') },
      { name: 'two', run: () => void order.push('two') },
    ];
    const runner = new StartupRunner(shell, tasks);
    runner.start();
    expect(order).toEqual([]);
    await tick();
    expect(order).toEqual(['one', 'two']);
    runner.dispose();
  });

  it('runs for a folder that is tracked later, once, and not for the same folder twice', async () => {
    const first = createTestWorkspace({ root: '/a' }).workspace;
    const second = createTestWorkspace({ root: '/b' }).workspace;
    const fake = fakeShell([first]);
    const seen: string[] = [];
    const runner = new StartupRunner(fake.shell, [
      { name: 't', run: (_s, w) => void seen.push(w.root) },
    ]);
    runner.start();
    runner.start();
    fake.add(second);
    fake.add(second);
    await tick();
    expect(seen).toEqual(['/a', '/b']);
    runner.dispose();
  });

  it('logs a failing step and goes on with the next one', async () => {
    const { workspace } = createTestWorkspace({ root: '/a' });
    const fake = fakeShell([workspace]);
    const ran: string[] = [];
    const runner = new StartupRunner(fake.shell, [
      {
        name: 'broken',
        run: () => {
          throw new Error('boom');
        },
      },
      { name: 'after', run: () => void ran.push('after') },
    ]);
    runner.start();
    await tick();
    expect(ran).toEqual(['after']);
    expect(
      fake.log.entries.some((e) =>
        /Startup step "broken" failed for a: boom/.test(String(e.message)),
      ),
    ).toBe(true);
  });

  it('stops after dispose and for a disposed workspace', async () => {
    const live = createTestWorkspace({ root: '/a' }).workspace;
    const gone = createTestWorkspace({ root: '/b' }).workspace;
    gone.dispose();
    const fake = fakeShell([live, gone]);
    const seen: string[] = [];
    const runner = new StartupRunner(fake.shell, [
      { name: 't', run: (_s, w) => void seen.push(w.root) },
    ]);
    runner.start();
    await tick();
    expect(seen).toEqual(['/a']);
    runner.dispose();
    fake.add(createTestWorkspace({ root: '/c' }).workspace);
    await tick();
    expect(seen).toEqual(['/a']);
  });
});

describe('the startup steps of the shell', () => {
  it('rebuild the graph and then compute staleness, and log both in that order', async () => {
    const calls: string[] = [];
    const { workspace } = createTestWorkspace({
      root: '/a',
      registrations: [
        (registry) => {
          registry.register(
            ProvenanceGraphServiceKey,
            () =>
              ({
                rebuild: () => {
                  calls.push('rebuild');
                  return Promise.resolve({ producers: [{}, {}], bindings: [{}], fingerprints: {} });
                },
              }) as never,
          );
          registry.register(
            StalenessDetectorKey,
            () =>
              ({
                recomputeAll: () => {
                  calls.push('recompute');
                  return Promise.resolve();
                },
                lastKnownStale: () => [{}, {}, {}],
              }) as never,
          );
        },
      ],
    });
    const fake = fakeShell([workspace]);
    const step = STARTUP_TASKS.find((task) => task.name === 'graph and staleness');
    await step?.run(fake.shell, workspace);
    expect(calls).toEqual(['rebuild', 'recompute']);
    const lines = fake.log.entries.map((e) => String(e.message));
    expect(lines[0]).toMatch(/graph rebuilt, 2 producers and 1 bindings/);
    expect(lines[1]).toMatch(/staleness computed, 3 not fresh/);
  });

  it('do nothing while the graph service is not registered', async () => {
    const { workspace } = createTestWorkspace({ root: '/a' });
    const fake = fakeShell([workspace]);
    const step = STARTUP_TASKS.find((task) => task.name === 'graph and staleness');
    await step?.run(fake.shell, workspace);
    expect(fake.log.entries).toEqual([]);
  });
});
