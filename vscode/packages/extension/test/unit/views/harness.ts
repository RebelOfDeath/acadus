import {
  featureState,
  type SetupCatalogue,
  type SetupFact,
  SetupServiceKey,
  type SetupStatus,
  ProvenanceGraphServiceKey,
  StalenessDetectorKey,
  type AcadusWorkspace,
  type ManifestProblem,
  type ProvenanceGraph,
  type StaleStatus,
} from '@acadus/core';
import { createTestWorkspace, sourceResources } from '@acadus/core/testing';
import features from '../../../../core/resources/setup/features.json' with { type: 'json' };
import type { StartContext } from '../../../src/views/overview/OverviewController';
import type { ProjectHub } from '../../../src/views/ProjectHub';
import { ProjectModel } from '../../../src/views/ProjectModel';
import { defaultPorts } from '../../../src/views/defaultPorts';
import type { ViewPorts } from '../../../src/views/ports';
import type { WebviewLike } from '../../../src/views/messaging';
import type { ControllerEnvironment } from '../../../src/views/ViewController';

/** The shared list of features when `facts` hold. */
export function setupStatus(...facts: SetupFact[]): SetupStatus {
  const catalogue = features as SetupCatalogue;
  return {
    catalogue,
    features: catalogue.features.map((feature) => ({
      feature,
      state: featureState(catalogue, feature, new Set(facts)),
    })),
  };
}

/** The Overview's view of a window without a project: the folder of `workspace`, or no folder. */
export function startContext(workspace?: AcadusWorkspace): StartContext & { fire(): void } {
  const listeners = new Set<() => void>();
  return {
    workspace: () => Promise.resolve(workspace),
    resources: sourceResources(),
    onDidChange: (listener) => {
      listeners.add(listener);
      return { dispose: () => void listeners.delete(listener) };
    },
    fire: () => listeners.forEach((listener) => listener()),
  };
}

/** A webview the tests drive: it records what the host posts and lets a test send messages as the page. */
export class FakeWebview implements WebviewLike {
  readonly posted: Record<string, unknown>[] = [];
  private listeners = new Set<(message: unknown) => void>();
  postResult = true;

  postMessage(message: unknown): PromiseLike<boolean> {
    this.posted.push(message as Record<string, unknown>);
    return Promise.resolve(this.postResult);
  }

  onDidReceiveMessage(listener: (message: unknown) => void): { dispose(): void } {
    this.listeners.add(listener);
    return { dispose: () => void this.listeners.delete(listener) };
  }

  /** Send a message as the page. */
  send(message: unknown): void {
    for (const listener of [...this.listeners]) listener(message);
  }

  events(name: string): unknown[] {
    return this.posted
      .filter((m) => m['type'] === 'event' && m['name'] === name)
      .map((m) => m['payload']);
  }

  responses(): Record<string, unknown>[] {
    return this.posted.filter((m) => m['type'] === 'response');
  }

  /** The answer to request `id`, once the host has posted it. */
  async answer(id: number): Promise<Record<string, unknown> | undefined> {
    for (let i = 0; i < 50; i++) {
      const found = this.responses().find((m) => m['id'] === id);
      if (found) return found;
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    return undefined;
  }

  /** Ask a request as the page and wait for the answer. */
  async request(
    id: number,
    method: string,
    params?: unknown,
  ): Promise<Record<string, unknown> | undefined> {
    this.send({ type: 'request', id, method, params });
    return await this.answer(id);
  }

  ready(): void {
    this.send({ type: 'notify', name: 'ready' });
  }
}

export interface TestEnvironment extends ControllerEnvironment {
  readonly executed: { id: string; args: readonly unknown[] }[];
  readonly logged: string[];
  result: unknown;
}

export function testEnvironment(): TestEnvironment {
  const logged: string[] = [];
  const executed: { id: string; args: readonly unknown[] }[] = [];
  const environment: TestEnvironment = {
    executed,
    logged,
    result: undefined,
    log: {
      info: (m) => void logged.push(`info: ${m}`),
      warn: (m) => void logged.push(`warn: ${m}`),
      error: (m) => void logged.push(`error: ${m}`),
    },
    execute: (id, args) => {
      executed.push({ id, args });
      return Promise.resolve(environment.result);
    },
  };
  return environment;
}

export interface TestProject {
  readonly test: ReturnType<typeof createTestWorkspace>;
  readonly workspace: AcadusWorkspace;
  readonly model: ProjectModel;
  readonly ports: ViewPorts;
  readonly hub: ProjectHub;
  /** What the fake graph and staleness services currently hold. */
  state: { graph: ProvenanceGraph; stale: StaleStatus[]; problems: ManifestProblem[] };
  /** How many times `allStale` ran. */
  readonly staleCalls: { count: number };
  /** Tell the hub that the snapshot changed, as the real hub does. */
  fireSnapshot(): void;
  fireProject(): void;
}

export function testProject(
  options: {
    files?: Record<string, string>;
    graph?: ProvenanceGraph;
    stale?: StaleStatus[];
    problems?: ManifestProblem[];
    ports?: Partial<ViewPorts>;
    /** What the setup service finds. Default: a project with a tracked manuscript. */
    facts?: SetupFact[];
  } = {},
): TestProject {
  const state = {
    graph: options.graph ?? { producers: [], bindings: [], fingerprints: {} },
    stale: options.stale ?? [],
    problems: options.problems ?? [],
  };
  const staleCalls = { count: 0 };
  const test = createTestWorkspace({
    files: options.files ?? {},
    registrations: [
      (registry) => {
        registry.register(
          ProvenanceGraphServiceKey,
          () =>
            ({
              graph: () => state.graph,
              problems: () => state.problems,
            }) as never,
        );
        registry.register(
          SetupServiceKey,
          (ws) =>
            ({
              status: () =>
                Promise.resolve(
                  setupStatus(
                    ...(options.facts ?? ['project', 'tracked-manuscript']),
                    ...(ws.platform.settings.get('acadus.overleaf.remoteUrl') !== ''
                      ? (['overleaf'] as const)
                      : []),
                  ),
                ),
            }) as never,
        );
        registry.register(
          StalenessDetectorKey,
          () =>
            ({
              lastKnownStale: () => state.stale,
              allStale: () => {
                staleCalls.count++;
                return Promise.resolve(state.stale);
              },
            }) as never,
        );
      },
    ],
  });
  const workspace = test.workspace;
  const ports: ViewPorts = { ...defaultPorts(workspace), ...options.ports };
  const model = new ProjectModel(workspace, ports.facts, { warn: () => undefined });
  const snapshotListeners = new Set<(s: unknown) => void>();
  const projectListeners = new Set<(c: unknown) => void>();
  const context = { workspace, model, ports };
  model.onDidChange((snapshot) => snapshotListeners.forEach((l) => l(snapshot)));
  const hub = {
    context,
    workspace,
    onDidChangeSnapshot: (l: (s: unknown) => void) => {
      snapshotListeners.add(l);
      return { dispose: () => void snapshotListeners.delete(l) };
    },
    onDidChangeProject: (l: (c: unknown) => void) => {
      projectListeners.add(l);
      return { dispose: () => void projectListeners.delete(l) };
    },
    watch: (subscribe: (c: typeof context) => readonly { dispose(): void }[]) => {
      const held = subscribe(context);
      return { dispose: () => held.forEach((d) => d.dispose()) };
    },
  } as unknown as ProjectHub;
  if (options.facts && !options.facts.includes('project')) {
    // The hub has a context only for a folder with a manifest.
    Object.assign(hub, { context: undefined, workspace: undefined });
  }
  return {
    test,
    workspace,
    model,
    ports,
    hub,
    state,
    staleCalls,
    fireSnapshot: () => snapshotListeners.forEach((l) => l(model.snapshot)),
    fireProject: () => projectListeners.forEach((l) => l(context)),
  };
}

/** Let promises and zero-delay timers settle. */
export async function settle(times = 5): Promise<void> {
  for (let i = 0; i < times; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}
