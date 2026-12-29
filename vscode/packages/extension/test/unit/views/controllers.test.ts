import { describe, expect, it, vi } from 'vitest';
import type { RunsState } from '@acadus/webview-ui/views/runs/protocol';
import { ViewController } from '../../../src/views/ViewController';
import { OverviewController } from '../../../src/views/overview/OverviewController';
import {
  buildOverviewState,
  buildStartState,
  featureIcon,
  type OverviewInputs,
} from '../../../src/views/overview/state';
import { HELP_TOPICS } from '../../../src/help/docs';
import { FAILED_RUN_HINT, RunsController } from '../../../src/views/runs/RunsController';
import { REFRESH_DELAY_MS } from '../../../src/views/ProjectModel';
import { artifact, binding, producer, snapshot } from './fixtures';
import {
  FakeWebview,
  settle,
  setupStatus,
  startContext,
  testEnvironment,
  testProject,
} from './harness';

class Probe extends ViewController<{
  requests: object;
  events: { state: { n: number } };
  notifications: object;
}> {
  pushes = 0;
  fail = false;
  protected requests() {
    return {} as never;
  }
  protected push() {
    this.pushes++;
    if (this.fail) throw new Error('push failed');
  }
  poke(): void {
    this.invalidate();
  }
}

describe('ViewController', () => {
  it('pushes the state when the page says it is ready, and again when ready comes back', () => {
    const webview = new FakeWebview();
    const probe = new Probe(webview, testEnvironment()).start();
    expect(probe.pushes).toBe(0);
    webview.ready();
    webview.ready();
    expect(probe.pushes).toBe(2);
  });

  it('does not push before ready, and a change before ready is covered by the push at ready', () => {
    const webview = new FakeWebview();
    const probe = new Probe(webview, testEnvironment()).start();
    probe.poke();
    expect(probe.pushes).toBe(0);
    webview.ready();
    expect(probe.pushes).toBe(1);
  });

  it('remembers a change while hidden and pushes once when shown', () => {
    const webview = new FakeWebview();
    const probe = new Probe(webview, testEnvironment()).start();
    webview.ready();
    probe.setVisible(false);
    probe.poke();
    probe.poke();
    expect(probe.pushes).toBe(1);
    probe.setVisible(true);
    expect(probe.pushes).toBe(2);
    probe.setVisible(true);
    expect(probe.pushes).toBe(2);
  });

  it('logs a failing push and goes on', async () => {
    const webview = new FakeWebview();
    const env = testEnvironment();
    const probe = new Probe(webview, env).start();
    probe.fail = true;
    webview.ready();
    await settle();
    expect(env.logged.join()).toContain('push failed');
    probe.fail = false;
    probe.poke();
    expect(probe.pushes).toBe(2);
  });

  it('runs commands through the environment and refuses others', async () => {
    const webview = new FakeWebview();
    const env = testEnvironment();
    env.result = 42;
    new Probe(webview, env).start();
    expect(
      await webview.request(1, 'command', { id: 'acadus.reindexProject', args: [1] }),
    ).toMatchObject({ ok: true, result: 42 });
    expect(env.executed).toEqual([{ id: 'acadus.reindexProject', args: [1] }]);
    expect(await webview.request(2, 'command', { id: 'workbench.action.quit' })).toMatchObject({
      ok: false,
    });
    expect(env.executed).toHaveLength(1);
  });

  it('is quiet after dispose, and a push without start does not break dispose', () => {
    const webview = new FakeWebview();
    const probe = new Probe(webview, testEnvironment()).start();
    webview.ready();
    probe.dispose();
    probe.poke();
    webview.ready();
    expect(probe.pushes).toBe(1);
    expect(() => new Probe(new FakeWebview(), testEnvironment()).dispose()).not.toThrow();
  });

  it('disposes what it tracks', () => {
    const webview = new FakeWebview();
    const probe = new Probe(webview, testEnvironment()).start();
    const dispose = vi.fn();
    (probe as unknown as { track(d: { dispose(): void }): void }).track({ dispose });
    probe.dispose();
    expect(dispose).toHaveBeenCalledOnce();
  });
});

const baseInputs = (overrides: Partial<OverviewInputs> = {}): OverviewInputs => ({
  snapshot: snapshot(),
  hasManifest: true,
  templateName: 'Plain (no venue template)',
  overleaf: { remoteUrl: '', lastSyncedCommit: '', autoPullMinutes: 0 },
  setup: setupStatus('project', 'tracked-manuscript'),
  onboarding: { dismissed: false, propagated: false, approved: false, compiled: false },
  ...overrides,
});

const projectState = (inputs: OverviewInputs) => {
  const state = buildOverviewState(inputs);
  if (state.kind !== 'project') throw new Error('expected a project');
  return state;
};

describe('buildOverviewState', () => {
  const iris = snapshot({
    producers: [
      producer('train', { artifacts: [artifact('acc'), artifact('loss')] }),
      producer('plot'),
    ],
    bindings: [binding('acc'), binding('acc', 'a.tex'), binding('loss')],
  });

  it('asks what the person wants to do when there is no project', () => {
    const state = buildOverviewState(
      baseInputs({ hasManifest: false, setup: setupStatus('bibliography', 'knowledge-base') }),
    );
    if (state.kind !== 'start') throw new Error('expected the first screen');
    expect(state.question).toBe('What do you want to do?');
    expect(state.jobs.map((job) => [job.title, job.status, job.link?.command])).toEqual([
      ['Keep the numbers in my paper current', 'Ready', 'acadus.initializeProject'],
      ['Check my references', 'Needs acadus-kb', 'acadus.checkCitations'],
      ['Draw a figure', 'Ready', 'acadus.tikz.new'],
      ['Run experiments', 'Needs acadus-exp', 'acadus.setup.experiments'],
      ['Sync with Overleaf', 'Ready', 'acadus.connectOverleaf'],
    ]);
    expect(state.inUse.map((feature) => feature.title)).toEqual(['Ask my papers']);
    expect(state.available.map((feature) => feature.id)).toEqual([
      'slides',
      'pdf',
      'zotero',
      'rewrites',
      'rules',
      'comments',
      'template',
      'submission',
      'ideas',
      'agents',
    ]);
    // A missing .tex file is for the person to add; a missing project has a command.
    const find = (id: string) => state.available.find((feature) => feature.id === id);
    expect(find('pdf')).toMatchObject({ status: 'Needs a .tex file' });
    expect(find('pdf')?.link).toBeUndefined();
    expect(find('rules')?.link).toEqual({
      label: 'Initialize…',
      command: 'acadus.initializeProject',
    });
  });

  it('names what Acadus offers while no folder is open, without states and actions', () => {
    const state = buildStartState(setupStatus(), false);
    if (state.kind !== 'start') throw new Error('expected the first screen');
    expect(state.folderOpen).toBe(false);
    expect(state.jobs).toHaveLength(6);
    for (const row of [...state.jobs, ...state.available]) {
      expect(row.status).toBe('');
      expect(row.link).toBeUndefined();
    }
  });

  it('shows every feature once, in use or available, with an icon', () => {
    const used = projectState(
      baseInputs({ setup: setupStatus('project', 'tracked-manuscript', 'overleaf', 'rules') }),
    );
    expect(used.features.map((f) => f.id)).toEqual([
      'track',
      'current',
      'write',
      'overleaf',
      'rules',
    ]);
    const rest = used.available.map((f) => f.id);
    expect(rest).not.toContain('numbers');
    expect(rest).not.toContain('overleaf');
    expect(rest).toContain('papers');
    for (const { feature } of setupStatus().features)
      expect(featureIcon(feature.id), feature.id).not.toBe('circle-outline');
  });

  it('leaves the manuscript out of a project for experiments', () => {
    const state = projectState(
      baseInputs({ setup: setupStatus('project', 'experiments', 'acadus-exp') }),
    );
    expect(state.summary).toBeUndefined();
    expect(state.status).toBeUndefined();
    expect(state.getStarted).toBeUndefined();
    expect(state.features.map((f) => f.id)).toEqual(['experiments']);
    expect(state.available[0]?.id).toBe('numbers');
  });

  it('counts artifacts, producers and uses, with singular and plural nouns', () => {
    expect(projectState(baseInputs({ snapshot: iris })).summary).toBe(
      '2 artifacts from 2 producers, used 3 times in the manuscript',
    );
    const one = snapshot({
      producers: [producer('p', { artifacts: [artifact('a')] })],
      bindings: [binding('a')],
    });
    expect(projectState(baseInputs({ snapshot: one })).summary).toBe(
      '1 artifact from 1 producer, used 1 time in the manuscript',
    );
  });

  it('shows the first status that applies: problems, stale, up to date, nothing declared', () => {
    const withProblem = { ...iris, problems: [{ message: 'x' }, { message: 'y' }] };
    expect(projectState(baseInputs({ snapshot: withProblem })).status).toEqual({
      tone: 'error',
      text: '2 manifest problems; see the Issues tab',
    });
    const stale = { ...iris, stale: [{ artifactId: 'acc', reason: 'INPUT_CHANGED' as const }] };
    expect(projectState(baseInputs({ snapshot: stale })).status).toEqual({
      tone: 'warning',
      text: '1 artifact out of date',
      link: { label: 'Regenerate all', command: 'acadus.regenerateAllStale' },
    });
    expect(projectState(baseInputs({ snapshot: iris })).status).toEqual({
      tone: 'ok',
      text: 'Every result in the manuscript is up to date',
    });
    expect(projectState(baseInputs()).status).toMatchObject({
      tone: 'info',
      text: 'No results declared yet',
      link: { label: 'Register a producer…' },
    });
  });

  it('warns when the PDF is out of date and only then', () => {
    expect(
      projectState(baseInputs({ snapshot: snapshot({ pdfCurrent: false }) })).pdfOutOfDate,
    ).toBe(true);
    expect(
      projectState(baseInputs({ snapshot: snapshot({ pdfCurrent: true }) })).pdfOutOfDate,
    ).toBe(false);
    expect(projectState(baseInputs()).pdfOutOfDate).toBe(false);
  });

  it('lists the steps to the first tracked number with their state', () => {
    const steps = projectState(
      baseInputs({
        snapshot: { ...iris, graph: { ...iris.graph, bindings: [] } },
        onboarding: { dismissed: false, propagated: true, approved: false, compiled: false },
      }),
    ).getStarted?.steps;
    expect(steps?.map((s) => [s.label, s.done])).toEqual([
      ['Initialize the project', true],
      ['Register a producer', true],
      ['Bind a value in the manuscript', false],
      ['Regenerate (run a producer)', true],
      ['Approve a rewrite (optional)', false],
      ['Compile the PDF (optional)', false],
    ]);
    expect(steps?.filter((s) => s.optional)).toHaveLength(2);
  });

  it('hides Get Started when dismissed or when the required steps are done, whatever the optional ones say', () => {
    const done = { dismissed: false, propagated: true, approved: true, compiled: true };
    expect(
      projectState(baseInputs({ snapshot: iris, onboarding: done })).getStarted,
    ).toBeUndefined();
    expect(
      projectState(baseInputs({ onboarding: { ...done, dismissed: true, compiled: false } }))
        .getStarted,
    ).toBeUndefined();
    expect(
      projectState(
        baseInputs({
          snapshot: iris,
          onboarding: { ...done, approved: false, compiled: false },
        }),
      ).getStarted,
    ).toBeUndefined();
    expect(
      projectState(baseInputs({ snapshot: iris, onboarding: { ...done, propagated: false } }))
        .getStarted,
    ).toBeDefined();
  });

  const withFacts = (...facts: Parameters<typeof setupStatus>) =>
    setupStatus('project', 'tracked-manuscript', ...facts);

  it('describes Overleaf connected, with the commit shortened', () => {
    const feature = (lastSyncedCommit: string, autoPullMinutes: number) =>
      projectState(
        baseInputs({
          setup: withFacts('overleaf'),
          overleaf: {
            remoteUrl: 'https://git.overleaf.com/66f0abc',
            lastSyncedCommit,
            autoPullMinutes,
          },
        }),
      ).features.find((f) => f.id === 'overleaf');
    const synced = feature('1a2b3c4d5e6f', 5);
    expect(synced?.description).toBe(
      'Connected to 66f0abc, last synced at 1a2b3c4, pulling every 5 min.',
    );
    expect(synced?.status).toBe('Synced at 1a2b3c4');
    expect(synced?.links.map((l) => l.label)).toEqual(['Pull', 'Push']);
    expect(feature('', 0)?.description).toBe('Connected to 66f0abc, not synced yet.');
  });

  it('describes the knowledge base from its facts', () => {
    const present = {
      ...snapshot(),
      facts: {
        pdfCurrent: undefined,
        knowledgeBase: { present: true, name: 'lit', papers: 12, openProposals: 2 },
      },
    };
    const row = projectState(
      baseInputs({ snapshot: present, setup: withFacts('knowledge-base') }),
    ).features.find((f) => f.id === 'knowledge-base');
    expect(row?.description).toBe('12 papers in lit, 2 proposals to review.');
    expect(row?.links[0]?.label).toBe('Open');
  });

  it('names the agents that connected, and offers to connect some until then (AGT-34)', () => {
    const none = projectState(baseInputs({ mcpPort: 52293, mcpAgents: [] }));
    expect(none.features.map((f) => f.id)).not.toContain('agents');
    expect(none.available.find((f) => f.id === 'agents')?.status).toBe('Ready');
    const some = projectState(
      baseInputs({ mcpPort: 52293, mcpAgents: ['claude-code', 'codex-mcp-client'] }),
    );
    expect(some.available.map((f) => f.id)).not.toContain('agents');
    const row = some.features.find((f) => f.id === 'agents');
    expect(row?.description).toContain('on port 52293');
    expect(row?.status).toBe('claude-code, codex-mcp-client');
  });

  it('names the template and gives every feature a documentation topic', () => {
    const state = projectState(baseInputs({ templateName: 'ACM (acmart, sigconf)' }));
    expect(state.available.find((f) => f.id === 'template')?.status).toBe('ACM (acmart, sigconf)');
    for (const row of [...state.features, ...state.available])
      expect(HELP_TOPICS[row.topic], row.topic).toBeDefined();
  });
});

describe('OverviewController', () => {
  it('pushes the project state on ready and when the snapshot changes', async () => {
    const project = testProject({ files: { '/project/.acadus/manifest.yaml': 'version: 1\n' } });
    const webview = new FakeWebview();
    new OverviewController(
      webview,
      testEnvironment(),
      project.hub,
      startContext(project.workspace),
    ).start();
    webview.ready();
    await settle();
    expect(webview.events('state')).toHaveLength(1);
    expect(webview.events('state')[0]).toMatchObject({ kind: 'project', name: 'project' });
    project.fireSnapshot();
    await settle();
    expect(webview.events('state')).toHaveLength(2);
  });

  it('shows the first screen without a manifest, and looks again when the folder changed', async () => {
    const project = testProject({ facts: [] });
    const folder = startContext(project.workspace);
    const webview = new FakeWebview();
    new OverviewController(webview, testEnvironment(), project.hub, folder).start();
    webview.ready();
    await settle();
    expect(webview.events('state')[0]).toMatchObject({ kind: 'start', folderOpen: true });
    folder.fire();
    await settle();
    expect(webview.events('state')).toHaveLength(2);
  });

  it('lists the features without actions while no folder is open', async () => {
    const project = testProject({ facts: [] });
    const webview = new FakeWebview();
    new OverviewController(webview, testEnvironment(), project.hub, startContext()).start();
    webview.ready();
    await settle();
    expect(webview.events('state')[0]).toMatchObject({ kind: 'start', folderOpen: false });
  });

  it('records Hide in the workspace state and pushes again without the checklist', async () => {
    const project = testProject({ files: { '/project/.acadus/manifest.yaml': 'version: 1\n' } });
    const webview = new FakeWebview();
    new OverviewController(
      webview,
      testEnvironment(),
      project.hub,
      startContext(project.workspace),
    ).start();
    webview.ready();
    await settle();
    expect((webview.events('state')[0] as { getStarted?: unknown }).getStarted).toBeDefined();
    expect(await webview.request(1, 'hideGetStarted')).toMatchObject({ ok: true });
    await settle();
    expect(project.workspace.platform.state.get('acadus.onboarding.dismissed')).toBe(true);
    expect((webview.events('state').at(-1) as { getStarted?: unknown }).getStarted).toBeUndefined();
  });

  it('updates when a setting or the MCP server changes', async () => {
    const project = testProject({ files: { '/project/.acadus/manifest.yaml': 'version: 1\n' } });
    const webview = new FakeWebview();
    new OverviewController(
      webview,
      testEnvironment(),
      project.hub,
      startContext(project.workspace),
    ).start();
    webview.ready();
    await settle();
    await project.workspace.platform.settings.update(
      'acadus.overleaf.remoteUrl',
      'https://git.overleaf.com/abc',
      'workspace',
    );
    await settle();
    const last = webview.events('state').at(-1) as {
      features: { id: string; description: string }[];
    };
    expect(last.features.find((f) => f.id === 'overleaf')?.description).toContain(
      'Connected to abc',
    );
  });
});

const runRecord = (id: string, overrides: Record<string, unknown> = {}) =>
  JSON.stringify({
    schema_version: 2,
    run_id: id,
    producer_id: 'train',
    runner: 'built-in',
    state: 'finished',
    state_history: [],
    timestamp: '2026-11-26T14:05:09Z',
    ...overrides,
  });

describe('RunsController', () => {
  function setup(files: Record<string, string>, hints = { taken: new Set<string>() }) {
    const project = testProject({ files });
    const webview = new FakeWebview();
    let changed: () => void = () => undefined;
    new RunsController(webview, testEnvironment(), {
      hub: project.hub,
      hints: { takeOnce: (id) => (hints.taken.has(id) ? false : (hints.taken.add(id), true)) },
      watchRuns: (_root, onChange) => {
        changed = onChange;
        return { dispose: () => undefined };
      },
    }).start();
    return { project, webview, fireWatcher: () => changed(), hints };
  }
  const state = (webview: FakeWebview) => webview.events('state').at(-1) as RunsState;

  it('sends the rows of the records newest first', async () => {
    const { webview } = setup({
      '/project/.acadus/runs/a.json': runRecord('a', { timestamp: '2026-11-26T10:00:00Z' }),
      '/project/.acadus/runs/b.json': runRecord('b', {
        timestamp: '2026-11-26T12:00:00Z',
        state: 'running',
      }),
    });
    webview.ready();
    await settle();
    expect(state(webview).runs.map((r) => [r.id, r.state, r.active])).toEqual([
      ['b', 'running', true],
      ['a', 'finished', false],
    ]);
    expect(state(webview).truncated).toBe(false);
  });

  it('shows the failed-run hint once per install', async () => {
    const files = {
      '/project/.acadus/runs/f.json': runRecord('f', { state: 'failed', exit_code: 2 }),
    };
    const first = setup(files);
    first.webview.ready();
    await settle();
    expect(state(first.webview).hint).toBe(FAILED_RUN_HINT);
    first.webview.ready();
    await settle();
    expect(state(first.webview).hint).toBeUndefined();
    const second = setup(files, first.hints);
    second.webview.ready();
    await settle();
    expect(state(second.webview).hint).toBeUndefined();
  });

  it('gives no hint when no run failed', async () => {
    const { webview, hints } = setup({ '/project/.acadus/runs/a.json': runRecord('a') });
    webview.ready();
    await settle();
    expect(state(webview).hint).toBeUndefined();
    expect(hints.taken.size).toBe(0);
  });

  it('refreshes on the run events and the watcher, once for a burst, and never on a timer of its own', async () => {
    const { project, webview, fireWatcher } = setup({
      '/project/.acadus/runs/a.json': runRecord('a'),
    });
    webview.ready();
    await settle();
    const before = webview.events('state').length;
    const bus = project.workspace.platform.events;
    bus.emit('runsChanged');
    bus.emit('runStarted', { runId: 'x', producerId: 'p', runner: 'built-in' });
    bus.emit('runProgress', { runId: 'x', producerId: 'p', state: 'running' });
    bus.emit('runFinished', { runId: 'x', producerId: 'p', state: 'finished' });
    fireWatcher();
    expect(webview.events('state')).toHaveLength(before);
    await project.test.platform.clock.advance(REFRESH_DELAY_MS);
    await settle();
    expect(webview.events('state')).toHaveLength(before + 1);
    await settle();
    expect(webview.events('state')).toHaveLength(before + 1);
  });

  it('pushes again after a run event, once the burst has settled', async () => {
    const setupped = setup({ '/project/.acadus/runs/a.json': runRecord('a') });
    const { project, webview } = setupped;
    webview.ready();
    await settle();
    const controllerCount = webview.events('state').length;
    expect(controllerCount).toBe(1);
    project.test.platform.events.emit('runsChanged');
    await project.test.platform.clock.advance(REFRESH_DELAY_MS);
    await settle();
    expect(webview.events('state')).toHaveLength(2);
  });
});
