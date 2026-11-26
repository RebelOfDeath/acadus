import { describe, expect, it } from 'vitest';
import type { NavTarget, Trajectory } from '@acadus/core';
import { TrajectoryController } from '../../../src/kb/trajectory/TrajectoryController';
import { controllerEnvironment, FakeWebview, waitUntil } from './support';

const two: NavTarget[] = [
  { type: 'project-file', path: '.acadus/plans/p.md', label: 'Plan file' },
  { type: 'kb-route', route: 'x/ideation/idea/i', label: 'Idea page' },
];

function trajectory(events: { targets: NavTarget[] }[]): Trajectory {
  return {
    ideaId: 'idea-a-abcdef',
    title: 'A',
    status: 'active',
    currentVersion: 1,
    notes: [],
    events: events.map((event, index) => ({
      at: index,
      atText: String(index),
      kind: 'plan',
      title: `Event ${index}`,
      detail: '',
      version: 1,
      sides: ['project'],
      id: null,
      targets: event.targets,
      sortAt: index,
      inKb: false,
      inProject: true,
    })),
  };
}

function setup(events = [{ targets: two }, { targets: [] }, { targets: [two[1]!] }]) {
  const webview = new FakeWebview();
  const opened: NavTarget[] = [];
  const reloaded: string[] = [];
  const chosen: { pick: number | undefined } = { pick: 1 };
  const controller = new TrajectoryController(
    webview,
    controllerEnvironment(),
    trajectory(events),
    '/project',
    {
      open: (target) => Promise.resolve(void opened.push(target)),
      reload: (id) => Promise.resolve(void reloaded.push(id)),
      choose: (targets) =>
        Promise.resolve(chosen.pick === undefined ? undefined : targets[chosen.pick]),
    },
  ).start();
  return { webview, opened, reloaded, chosen, controller };
}

describe('the trajectory panel of the host (ACT-77, ACT-78)', () => {
  it('sends the timeline when the page is ready, and again when the trajectory is updated', async () => {
    const { webview, controller } = setup();
    webview.notify('ready');
    await waitUntil(() => webview.events('state').length === 1);
    expect(webview.last('state')).toMatchObject({ ideaId: 'idea-a-abcdef', workspace: '/project' });
    controller.update(trajectory([{ targets: [] }]));
    await waitUntil(() => webview.events('state').length === 2);
    expect((webview.last('state') as { events: unknown[] }).events).toHaveLength(1);
  });

  it('opens the first target of a row, or the one asked for', async () => {
    const { webview, opened } = setup();
    expect(await webview.request(1, 'openTarget', { event: 0 })).toMatchObject({
      ok: true,
      result: true,
    });
    expect(opened).toEqual([two[0]]);
    await webview.request(2, 'openTarget', { event: 0, target: 1 });
    expect(opened).toEqual([two[0], two[1]]);
  });

  it('opens nothing for a row with no target', async () => {
    const { webview, opened } = setup();
    expect(await webview.request(1, 'openTarget', { event: 1 })).toMatchObject({
      ok: true,
      result: false,
    });
    expect(opened).toEqual([]);
  });

  it('refuses a row or a target that the trajectory does not have, since the page is untrusted', async () => {
    const { webview, opened } = setup();
    for (const [id, params] of [
      [1, { event: 99 }],
      [2, { event: -1 }],
      [3, { event: 1.5 }],
      [4, { event: '0' }],
      [5, { event: 0, target: 7 }],
      [6, { event: 0, target: 'x' }],
      [7, {}],
    ] as const) {
      expect(await webview.request(id, 'openTarget', params)).toMatchObject({ ok: false });
    }
    expect(opened).toEqual([]);
  });

  it('asks which target when a row from the context menu has several, and opens it directly when there is one', async () => {
    const { controller, opened, chosen } = setup();
    expect(await controller.openFromMenu(0)).toBe(true);
    expect(opened).toEqual([two[1]]);
    expect(await controller.openFromMenu(2)).toBe(true);
    expect(opened).toEqual([two[1], two[1]]);
    chosen.pick = undefined;
    expect(await controller.openFromMenu(0)).toBe(false);
    expect(await controller.openFromMenu(1)).toBe(false);
    expect(await controller.openFromMenu(50)).toBe(false);
    expect(opened).toHaveLength(2);
  });

  it('reads the trajectory again on Reload', async () => {
    const { webview, reloaded } = setup();
    expect(await webview.request(1, 'reload')).toMatchObject({ ok: true });
    expect(reloaded).toEqual(['idea-a-abcdef']);
  });
});
