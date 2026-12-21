import { describe, expect, it, vi } from 'vitest';
import type { RunsState } from '@acadus/webview-ui/views/runs/protocol';
import { ViewController } from '../../../src/views/ViewController';
import { OverviewController } from '../../../src/views/overview/OverviewController';
import { buildOverviewState, type OverviewInputs } from '../../../src/views/overview/state';
import { FAILED_RUN_HINT, RunsController } from '../../../src/views/runs/RunsController';
import { REFRESH_DELAY_MS } from '../../../src/views/ProjectModel';
import { artifact, binding, producer, snapshot } from './fixtures';
import { FakeWebview, settle, testEnvironment, testProject } from './harness';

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
  mcpRunning: false,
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

  it('says the project is not an Acadus project without a manifest', () => {
    expect(buildOverviewState(baseInputs({ hasManifest: false }))).toEqual({ kind: 'notSetUp' });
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

  it('lists the seven Get Started steps with their state', () => {
    const steps = projectState(
      baseInputs({
        snapshot: iris,
        onboarding: { dismissed: false, propagated: true, approved: false, compiled: false },
      }),
    ).getStarted?.steps;
    expect(steps?.map((s) => [s.label, s.done])).toEqual([
      ['Initialize the project', true],
      ['Register a producer', true],
      ['Bind a value in the manuscript', true],
      ['Regenerate (run a producer)', true],
      ['Approve a rewrite', false],
      ['Compile the PDF (LaTeX projects)', false],
      ['Start a literature knowledge base (optional)', false],
    ]);
    expect(steps?.[6]?.optional).toBe(true);
  });

  it('hides Get Started when dismissed or when steps 1 to 6 are done, whatever the optional step says', () => {
    const done = { dismissed: false, propagated: true, approved: true, compiled: true };
    expect(
      projectState(baseInputs({ snapshot: iris, onboarding: done })).getStarted,
    ).toBeUndefined();
    expect(
      projectState(baseInputs({ onboarding: { ...done, dismissed: true, compiled: false } }))
        .getStarted,
    ).toBeUndefined();
    expect(
      projectState(baseInputs({ snapshot: iris, onboarding: { ...done, approved: false } }))
        .getStarted,
    ).toBeDefined();
  });

  it('describes Overleaf not connected and connected, with the commit shortened', () => {
    const feature = (inputs: OverviewInputs) =>
      projectState(inputs).features.find((f) => f.id === 'overleaf');
    expect(feature(baseInputs())?.description).toBe(
      'Sync the manuscript with an Overleaf project through git, with conflict review.',
    );
    expect(feature(baseInputs())?.links.map((l) => l.label)).toEqual(['Connect…']);
    const connected = baseInputs({
      overleaf: {
        remoteUrl: 'https://git.overleaf.com/66f0abc',
        lastSyncedCommit: '1a2b3c4d5e6f',
        autoPullMinutes: 5,
      },
    });
    expect(feature(connected)?.description).toBe(
      'Connected to 66f0abc, last synced at 1a2b3c4, pulling every 5 min.',
    );
    expect(feature(connected)?.links.map((l) => l.label)).toEqual(['Pull', 'Push']);
    const fresh = baseInputs({
      overleaf: {
        remoteUrl: 'https://git.overleaf.com/x',
        lastSyncedCommit: '',
        autoPullMinutes: 0,
      },
    });
    expect(feature(fresh)?.description).toBe('Connected to x, not synced yet.');
  });

  it('gives the features with a state a short status for their row', () => {
    const status = (inputs: OverviewInputs, id: string) =>
      projectState(inputs).features.find((f) => f.id === id)?.status;
    expect(status(baseInputs(), 'overleaf')).toBe('Not connected');
    expect(status(baseInputs(), 'knowledge-base')).toBe('Not set up');
    expect(status(baseInputs({ mcpRunning: true, mcpPort: 52293 }), 'agents')).toBe(
      'Server on port 52293',
    );
    expect(status(baseInputs({ templateName: 'Plain' }), 'template')).toBe('Plain');
    const synced = baseInputs({
      overleaf: {
        remoteUrl: 'https://git.overleaf.com/x',
        lastSyncedCommit: '1a2b3c4d',
        autoPullMinutes: 0,
      },
    });
    expect(status(synced, 'overleaf')).toBe('Synced at 1a2b3c4');
    expect(status(baseInputs(), 'track')).toBeUndefined();
  });

  it('describes the knowledge base from its facts', () => {
    const feature = (s: ReturnType<typeof snapshot>) =>
      projectState(baseInputs({ snapshot: s })).features.find((f) => f.id === 'knowledge-base');
    expect(feature(snapshot())?.links[0]?.label).toBe('Set up…');
    const present = {
      ...snapshot(),
      facts: {
        pdfCurrent: undefined,
        knowledgeBase: { present: true, name: 'lit', papers: 12, openProposals: 2 },
      },
    };
    expect(feature(present)?.description).toBe('12 papers in lit, 2 proposals to review.');
    expect(feature(present)?.links[0]?.label).toBe('Open');
  });

  it('says whether the MCP server runs and adds the Show MCP servers link only then', () => {
    const agents = (running: boolean) =>
      projectState(baseInputs({ mcpRunning: running })).features.find((f) => f.id === 'agents');
    expect(agents(false)?.links.map((l) => l.label)).toEqual(['Connect agents', 'Skill registry…']);
    expect(agents(true)?.links.map((l) => l.label)).toEqual([
      'Connect agents',
      'Show MCP servers',
      'Skill registry…',
    ]);
    expect(agents(true)?.description).toContain('VS Code has no built-in server');
  });

  it('shows the state of the MCP server: its port and the agents seen on it (AGT-34)', () => {
    const description = (inputs: Partial<OverviewInputs>) =>
      projectState(baseInputs({ mcpRunning: true, ...inputs })).features.find(
        (f) => f.id === 'agents',
      )?.description;
    expect(description({ mcpPort: 52293, mcpAgents: [] })).toContain(
      'The server is running on port 52293. No agent has connected in this window yet.',
    );
    expect(
      description({ mcpPort: 52293, mcpAgents: ['claude-code', 'codex-mcp-client'] }),
    ).toContain('Connected recently: claude-code, codex-mcp-client.');
    expect(description({})).toContain('The server is running. No agent has connected');
    const stopped = projectState(baseInputs({ mcpRunning: false })).features.find(
      (f) => f.id === 'agents',
    );
    expect(stopped?.description).not.toContain('The server is running');
  });

  it('names the template and gives every feature a documentation topic', () => {
    const state = projectState(baseInputs({ templateName: 'ACM (acmart, sigconf)' }));
    expect(state.features.find((f) => f.id === 'template')?.description).toContain(
      'Current template: ACM (acmart, sigconf).',
    );
    expect(state.features.every((f) => f.topic !== '')).toBe(true);
    expect(state.features.map((f) => f.id)).toHaveLength(8);
  });
});

describe('OverviewController', () => {
  it('pushes the project state on ready and when the snapshot changes', async () => {
    const project = testProject({ files: { '/project/.acadus/manifest.yaml': 'version: 1\n' } });
    const webview = new FakeWebview();
    new OverviewController(webview, testEnvironment(), project.hub).start();
    webview.ready();
    await settle();
    expect(webview.events('state')).toHaveLength(1);
    expect(webview.events('state')[0]).toMatchObject({ kind: 'project', name: 'project' });
    project.fireSnapshot();
    await settle();
    expect(webview.events('state')).toHaveLength(2);
  });

  it('shows the not-set-up state when the folder has no manifest', async () => {
    const project = testProject();
    const webview = new FakeWebview();
    new OverviewController(webview, testEnvironment(), project.hub).start();
    webview.ready();
    await settle();
    expect(webview.events('state')[0]).toEqual({ kind: 'notSetUp' });
  });

  it('records Hide in the workspace state and pushes again without the checklist', async () => {
    const project = testProject({ files: { '/project/.acadus/manifest.yaml': 'version: 1\n' } });
    const webview = new FakeWebview();
    new OverviewController(webview, testEnvironment(), project.hub).start();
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
    new OverviewController(webview, testEnvironment(), project.hub).start();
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
