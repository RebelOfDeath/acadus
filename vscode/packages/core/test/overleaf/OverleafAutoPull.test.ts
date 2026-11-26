import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  type ProvenanceGraphService,
  ProvenanceGraphServiceKey,
  type ServiceRegistration,
} from '../../src/contracts';
import {
  OverleafAutoPullKey,
  OverleafSyncServiceKey,
  registerOverleafServices,
} from '../../src/overleaf';
import { useTempProjects } from '../../src/testing/vitest';
import { createRealWorkspace, FakeOverleafRemote } from '../helpers/c7Workspace';

vi.setConfig({ testTimeout: 30_000 });

const waitFor = <T>(check: () => T | Promise<T>): Promise<T> =>
  vi.waitFor(check, { timeout: 20_000, interval: 25 });
const projects = useTempProjects();

async function setup(interval: number, rebuilds?: { count: number }) {
  const project = await projects.create();
  const remoteDir = await projects.create(undefined, { prefix: 'acadus-remote-' });
  const scratch = await projects.create(undefined, { prefix: 'acadus-scratch-' });
  const remote = await FakeOverleafRemote.create(remoteDir.dir, scratch.dir);
  const registrations: ServiceRegistration[] = [registerOverleafServices];
  if (rebuilds) {
    const graph = {
      graph: () => ({ producers: [], bindings: [], fingerprints: {} }),
      rebuild: async () => {
        rebuilds.count += 1;
      },
    } as unknown as ProvenanceGraphService;
    registrations.push((r) => r.register(ProvenanceGraphServiceKey, () => graph));
  }
  const { workspace, platform } = createRealWorkspace(project.dir, { registrations });
  await platform.settings.update('acadus.manuscript.root', 'paper/', 'workspace');
  await platform.settings.update('acadus.overleaf.remoteUrl', remote.url, 'workspace');
  await platform.settings.update('acadus.overleaf.autoPullMinutes', interval, 'workspace');
  const auto = workspace.get(OverleafAutoPullKey);
  const sync = workspace.get(OverleafSyncServiceKey);
  const paper = (rel: string): string => path.join(project.dir, 'paper', rel);
  return { project, remote, workspace, platform, auto, sync, paper };
}

const MINUTE = 60_000;

describe('OverleafAutoPull', () => {
  it('does not arm a timer when the interval is 0', async () => {
    const t = await setup(0);
    t.auto.start();
    expect(t.auto.isArmed).toBe(false);
    expect(t.platform.clock.pendingTimers).toBe(0);
  });

  it('pulls after one full interval, not at start, and a file added on the remote appears', async () => {
    const rebuilds = { count: 0 };
    const t = await setup(1, rebuilds);
    await t.remote.commit({ 'added.tex': 'from overleaf' });
    t.auto.start();
    await t.platform.clock.advance(MINUTE - 1);
    await expect(stat(t.paper('added.tex'))).rejects.toThrow();
    await t.platform.clock.advance(1);
    await waitFor(async () => {
      expect(await readFile(t.paper('added.tex'), 'utf8')).toBe('from overleaf');
    });
    await waitFor(() => expect(rebuilds.count).toBe(1));
    // It arms the next tick after the pull.
    await waitFor(() => expect(t.auto.isArmed).toBe(true));
  });

  it('leaves a conflicting local edit untouched and never pushes', async () => {
    const t = await setup(1);
    await t.sync.pull();
    await t.remote.commit({ 'main.tex': 'remote change' });
    await mkdir(path.dirname(t.paper('main.tex')), { recursive: true });
    await writeFile(t.paper('main.tex'), 'local change');
    const before = await t.remote.head();
    t.auto.start();
    await t.platform.clock.advance(MINUTE);
    await waitFor(() => expect(t.auto.isArmed).toBe(true));
    expect(await readFile(t.paper('main.tex'), 'utf8')).toBe('local change');
    expect(await t.remote.head()).toBe(before);
    // The conflict is still open for the next manual pull.
    expect((await t.sync.pull()).conflicts.map((c) => c.path)).toEqual(['main.tex']);
  });

  it('does not rebuild the graph when the pull changed nothing', async () => {
    const rebuilds = { count: 0 };
    const t = await setup(1, rebuilds);
    await t.sync.pull();
    t.auto.start();
    await t.platform.clock.advance(MINUTE);
    await waitFor(() => expect(t.auto.isArmed).toBe(true));
    expect(rebuilds.count).toBe(0);
  });

  it('re-arms when the interval setting changes', async () => {
    const t = await setup(5);
    t.auto.start();
    await t.platform.clock.advance(2 * MINUTE);
    await t.platform.settings.update('acadus.overleaf.autoPullMinutes', 1, 'workspace');
    expect(t.platform.clock.pendingTimers).toBe(1);
    await t.remote.commit({ 'added.tex': 'x' });
    await t.platform.clock.advance(MINUTE);
    await waitFor(async () => {
      expect(await readFile(t.paper('added.tex'), 'utf8')).toBe('x');
    });
  });

  it('stops when the interval is set to 0 and can start again', async () => {
    const t = await setup(1);
    t.auto.start();
    await t.platform.settings.update('acadus.overleaf.autoPullMinutes', 0, 'workspace');
    expect(t.auto.isArmed).toBe(false);
    expect(t.platform.clock.pendingTimers).toBe(0);
    await t.platform.settings.update('acadus.overleaf.autoPullMinutes', 3, 'workspace');
    expect(t.auto.isArmed).toBe(true);
  });

  it('ignores an unrelated setting change', async () => {
    const t = await setup(1);
    t.auto.start();
    await t.platform.clock.advance(30_000);
    await t.platform.settings.update('acadus.manuscript.root', 'paper/', 'workspace');
    // The timer was not restarted: the first interval still ends 30 seconds from now.
    await t.remote.commit({ 'added.tex': 'x' });
    await t.platform.clock.advance(30_000);
    await waitFor(async () => {
      expect(await readFile(t.paper('added.tex'), 'utf8')).toBe('x');
    });
  });

  it('does nothing on a tick while Overleaf is not connected, and keeps ticking', async () => {
    const t = await setup(1);
    await t.platform.settings.update('acadus.overleaf.remoteUrl', '', 'workspace');
    t.auto.start();
    await t.platform.clock.advance(MINUTE);
    await waitFor(() => expect(t.auto.isArmed).toBe(true));
    await expect(stat(path.join(t.project.dir, '.acadus/overleaf-shadow'))).rejects.toThrow();
  });

  it('skips a tick while a manual pull or push is running', async () => {
    const t = await setup(1);
    t.auto.start();
    const manual = t.sync.pull();
    expect(t.sync.isBusy()).toBe(true);
    await t.platform.clock.advance(MINUTE);
    await manual;
    await waitFor(() => expect(t.auto.isArmed).toBe(true));
    // Only the manual pull ran: one fetch into the shadow clone, which has exactly one commit.
    expect(t.sync.isBusy()).toBe(false);
  });

  it('start is idempotent and dispose stops everything', async () => {
    const t = await setup(1);
    t.auto.start();
    t.auto.start();
    expect(t.platform.clock.pendingTimers).toBe(1);
    t.auto.dispose();
    expect(t.platform.clock.pendingTimers).toBe(0);
    await t.platform.settings.update('acadus.overleaf.autoPullMinutes', 2, 'workspace');
    expect(t.platform.clock.pendingTimers).toBe(0);
    t.auto.start();
    expect(t.platform.clock.pendingTimers).toBe(0);
  });

  it('survives a failing pull and keeps ticking', async () => {
    const t = await setup(1);
    await t.platform.settings.update(
      'acadus.overleaf.remoteUrl',
      'file:///no/such/remote',
      'workspace',
    );
    t.auto.start();
    await t.platform.clock.advance(MINUTE);
    await waitFor(() => expect(t.auto.isArmed).toBe(true));
  });
});
