import * as vscode from 'vscode';
import {
  DirectoryResources,
  FileDocuments,
  loadSetupCatalogue,
  NodeFileSystem,
  ProvenanceGraphServiceKey,
  SetupServiceKey,
  StalenessDetectorKey,
  SystemClock,
  type BibSyncOutcome,
  type ProvenanceGraph,
  type StaleStatus,
} from '@acadus/core';
import { createTestWorkspace, type ScriptedPrompts } from '@acadus/core/testing';
import { registerViews, type RegisteredViews } from '../../src/views';
import { defaultPorts } from '../../src/views/defaultPorts';
import type { ViewPorts } from '../../src/views/ports';
import {
  DEMO_COLLECTIONS,
  DEMO_COMPARISON,
  DEMO_CONFLICTS,
  DEMO_EXPERIMENTS,
  DEMO_ITEMS,
  DEMO_LIBRARIES,
  DEMO_STALE,
  DEMO_STATUS,
  DEMO_TRACKED,
  demoGraph,
} from './demoData';

/**
 * The views over fake services, for the integration tests and the screenshots of the views that need acadus-exp
 * or Zotero. The folder is a real copy of the iris example, so opening files and logs is real; the graph,
 * the staleness, the experiments and the Zotero library are fixed data. Every call that a command makes on a fake
 * is recorded in `calls`.
 */
export interface HarnessApi {
  readonly views: RegisteredViews;
  readonly root: string;
  /** The prompts of the fake workspace, for scripting answers. */
  readonly prompts: ScriptedPrompts;
  readonly log: string[];
  readonly calls: { name: string; args: unknown[] }[];
  /** Replace the staleness and tell the views, as a recompute would. */
  setStale(stale: StaleStatus[]): Promise<void>;
  readonly graph: ProvenanceGraph;
  /** Change what the fake `add` answers. */
  addOutcome: BibSyncOutcome;
  readonly events: { emit(name: 'runsChanged' | 'graphRebuilt'): void };
}

export async function activate(context: vscode.ExtensionContext): Promise<HarnessApi> {
  const root =
    process.env['ACADUS_HARNESS_PROJECT'] ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  if (!root) throw new Error('The views harness needs a project folder (ACADUS_HARNESS_PROJECT).');
  const fs = new NodeFileSystem();
  const manuscript = await fs.readText(`${root}/paper/main.tex`).catch(() => '');
  const graph = demoGraph(manuscript);
  const state = { stale: [...DEMO_STALE] };
  const calls: HarnessApi['calls'] = [];
  const record = (name: string, ...args: unknown[]) => void calls.push({ name, args });

  const catalogue = await loadSetupCatalogue(
    new DirectoryResources(context.asAbsolutePath('resources')),
  );
  const features = catalogue.features.map((feature) => ({
    feature,
    state: { kind: 'ready' as const },
  }));

  const { workspace, platform } = createTestWorkspace({
    root,
    platform: { fs, documents: new FileDocuments(fs), clock: new SystemClock() },
    registrations: [
      (registry) => {
        registry.register(
          ProvenanceGraphServiceKey,
          () => ({ graph: () => graph, problems: () => [] }) as never,
        );
        registry.register(
          StalenessDetectorKey,
          () =>
            ({
              lastKnownStale: () => state.stale,
              allStale: () => Promise.resolve(state.stale),
            }) as never,
        );
        // The real list of features, each of them ready: the state of a part needs services the harness has not.
        registry.register(
          SetupServiceKey,
          () => ({ status: () => Promise.resolve({ catalogue, features }) }) as never,
        );
      },
    ],
  });
  await platform.settings.update('acadus.runner.kind', 'acadus-exp', 'workspace');

  const log: string[] = [];
  const channel = {
    info: (m: string) => void log.push(`info ${m}`),
    warn: (m: string) => void log.push(`warn ${m}`),
    error: (m: string) => void log.push(`error ${m}`),
  };
  const changed = new vscode.EventEmitter<unknown>();
  const api = {
    addOutcome: {
      success: true,
      message: 'Added the reference.',
      needsConflictResolution: false,
    } as BibSyncOutcome,
  };
  const base = defaultPorts(workspace);
  const ok = { ok: true } as const;
  const ports: Partial<ViewPorts> = {
    runs: {
      ...base.runs,
      cancel: (id) => (record('cancelRun', id), Promise.resolve(ok)),
      refresh: (id) => (record('refreshRun', id), Promise.resolve(ok)),
      export: (id) => (
        record('exportRun', id),
        Promise.resolve({ ok: true, path: `.acadus/exports/${id}.json` })
      ),
    },
    experiments: {
      runnerIsExp: () => true,
      list: () => Promise.resolve({ entries: DEMO_EXPERIMENTS }),
      status: (id) =>
        Promise.resolve(
          id === 'lr-sweep'
            ? { status: DEMO_STATUS }
            : { error: `No status for ${id} in the harness.` },
        ),
      compare: () => Promise.resolve({ comparison: DEMO_COMPARISON }),
      inFlight: () => Promise.resolve(true),
      filePath: (id) => Promise.resolve(`.acadus/experiments/${id}.yaml`),
      dryRun: (id) => (
        record('experiments.dryRun', id),
        Promise.resolve({
          plan: {
            experimentId: id,
            target: null,
            commit: null,
            configurations: 3,
            runs: 12,
            toRun: 8,
            skipped: 4,
            deferred: 0,
            warnings: [],
          },
        })
      ),
      run: (id, target, rerun) => (
        record('experiments.run', id, target, rerun),
        Promise.resolve(ok)
      ),
      cancel: (id) => (record('experiments.cancel', id), Promise.resolve(ok)),
      aggregate: (id) => (
        record('experiments.aggregate', id),
        Promise.resolve({
          ok: true as const,
          runs: 8,
          configurations: 2,
          path: `.acadus/experiments/${id}/aggregate.json`,
          unchanged: false,
        })
      ),
      promote: (request) => (
        record('experiments.promote', request),
        Promise.resolve({
          artifactId: 'lr_sweep_acc',
          producerId: 'lr-sweep',
          snippet: '\\acadusvalue{lr_sweep_acc}',
          inserted: false,
          problems: [],
        })
      ),
    },
    zotero: {
      testConnection: () =>
        Promise.resolve({ connected: true, detail: 'Connected to Zotero (HTTP 200).' }),
      libraries: () => Promise.resolve(DEMO_LIBRARIES),
      collections: (library) =>
        Promise.resolve(DEMO_COLLECTIONS.filter((c) => c.library.id === library.id)),
      collectionItems: (library, collection) =>
        Promise.resolve({
          items: library.isGroup ? [] : DEMO_ITEMS.slice(0, collection.key === 'OPT' ? 4 : 6),
          truncated: false,
        }),
      search: (_library, query) =>
        Promise.resolve({
          items: DEMO_ITEMS.filter((i) => i.title.toLowerCase().includes(query.toLowerCase())),
        }),
      itemLink: (library, key) => `zotero://select/library/items/${key}#${library.id}`,
    },
    bibliography: {
      tracked: () => Promise.resolve(DEMO_TRACKED),
      conflicts: () => Promise.resolve(DEMO_CONFLICTS),
      bibName: () => Promise.resolve('references.bib'),
      isBibliographyDeclared: () => Promise.resolve(true),
      add: (items) => (
        record(
          'bibliography.add',
          items.map((i) => i.key),
        ),
        Promise.resolve(items.map(() => api.addOutcome))
      ),
      remove: (key) => (
        record('bibliography.remove', key),
        Promise.resolve({ success: true, message: 'Removed.', needsConflictResolution: false })
      ),
    },
    targets: {
      list: () => Promise.resolve({ targets: [], default: null, problems: [] }),
      check: (target) =>
        Promise.resolve({ target: target ?? '', checks: [], failed: 0, warnings: 0 }),
    },
  };

  // The shell sets these keys from the folder; views are hidden without them.
  for (const key of ['acadus.hasManifest', 'acadus.hasAcadusDir', 'acadus.runnerIsExp']) {
    await vscode.commands.executeCommand('setContext', key, true);
  }

  const views = registerViews({
    context,
    log: channel,
    workspaces: {
      list: () => [workspace],
      forUri: () => workspace,
      onDidChange: changed.event,
      active: () => Promise.resolve(workspace),
    },
    resources: platform.resources,
    claimView: () => ({ dispose() {} }),
    registerCommand: (id, handler) => vscode.commands.registerCommand(id, handler),
    setContext: (key, value) => vscode.commands.executeCommand('setContext', key, value),
    ports: () => ports,
  });
  context.subscriptions.push(views);
  // The shell wires `Acadus: Show <view>`; the harness has no shell, so it does the same.
  for (const id of ['overview', 'provenance', 'issues', 'runs', 'experiments', 'zotero']) {
    context.subscriptions.push(
      vscode.commands.registerCommand(`acadus.${id}`, () =>
        vscode.commands.executeCommand(`acadus.${id}.focus`),
      ),
    );
  }

  return {
    views,
    root,
    prompts: platform.prompts,
    log,
    calls,
    graph,
    get addOutcome() {
      return api.addOutcome;
    },
    set addOutcome(value) {
      api.addOutcome = value;
    },
    events: { emit: (name) => platform.events.emit(name as 'runsChanged') },
    setStale: async (stale) => {
      state.stale = stale;
      platform.events.emit('stalenessUpdated', { statuses: stale });
      await new Promise((resolve) => setTimeout(resolve, 400));
    },
  };
}

export function deactivate(): void {}
