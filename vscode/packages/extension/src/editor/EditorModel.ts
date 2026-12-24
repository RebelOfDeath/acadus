import {
  type AcadusWorkspace,
  type ArtifactDecl,
  type Disposable,
  type ExperimentSupersession,
  experimentOriginOf,
  experimentSupersessionOf,
  FingerprintServiceKey,
  GitHeadKey,
  producerRunSummary,
  ProvenanceGraphServiceKey,
  RULES_PATH,
  StalenessDetectorKey,
  supersededMessage,
  type RuleContext,
  TextRuleServiceKey,
  toDisposable,
  type StaleReason,
} from '@acadus/core';
import { type ArtifactView, EMPTY_SNAPSHOT, type EditorSnapshot } from './model';

/** How long a burst of events waits before the snapshot is recomputed. */
export const REFRESH_DEBOUNCE_MS = 150;

/** At most this many artifacts are read at once. */
const CONCURRENCY = 8;

type Listener = (snapshot: EditorSnapshot) => void;

interface ValueEntry {
  readonly stamp: string;
  readonly value: string | undefined;
}

/**
 * The state the editor providers read: for every declared artifact its freshness, its current value, its
 * producer and whether a newer experiment result supersedes it. It is rebuilt off the hot path, after a
 * debounce, when the graph, the staleness snapshot, the runs or a file that holds an output change (the
 * events of the workspace's event bus), and a provider only reads the last snapshot, so nothing recomputes
 * while the user types. A listener hears about every new snapshot.
 *
 * Values are read through the fingerprint service and cached by the output file's modification time and size.
 * A lookup that fails (a missing file, an unreadable selector) leaves the value out and shows no error.
 */
export class EditorModel implements Disposable {
  private current: EditorSnapshot = EMPTY_SNAPSHOT;
  private readonly listeners = new Set<Listener>();
  private readonly values = new Map<string, ValueEntry>();
  private readonly subscriptions: Disposable[] = [];
  private timer: Disposable | undefined;
  private running: Promise<void> | undefined;
  private dirty = false;
  private disposed = false;
  private started = false;
  private supersession: ExperimentSupersession | undefined;
  private outputPaths = new Set<string>();

  constructor(private readonly workspace: AcadusWorkspace) {
    const { events } = workspace.platform;
    const schedule = (): void => this.schedule();
    this.subscriptions.push(
      events.on('graphRebuilt', schedule),
      events.on('stalenessUpdated', schedule),
      events.on('propagationCompleted', schedule),
      events.on('runsChanged', schedule),
      events.on('experimentsChanged', schedule),
      events.on('rulesChanged', schedule),
      events.on('filesChanged', ({ paths }) => {
        if (paths.some((path) => this.isRelevantPath(path))) this.schedule();
      }),
    );
  }

  /** A file whose change can alter a value or an experiment result: an output, or something under `.acadus/`. */
  private isRelevantPath(path: string): boolean {
    return (
      this.outputPaths.has(path) ||
      path === RULES_PATH ||
      path.startsWith('.acadus/experiments/') ||
      path.startsWith('.acadus/runs/')
    );
  }

  snapshot(): EditorSnapshot {
    return this.current;
  }

  onDidChange(listener: Listener): Disposable {
    this.listeners.add(listener);
    return toDisposable(() => this.listeners.delete(listener));
  }

  /**
   * Compute the first snapshot and follow the events from now on. The startup steps call it once the graph and
   * the staleness of the project were computed; events that come before are ignored, since a snapshot of a graph
   * that is still being built would show every binding as unknown.
   */
  start(): Promise<void> {
    this.started = true;
    return this.refresh();
  }

  /** Recompute soon. Bursts of events share one computation. */
  schedule(): void {
    if (this.disposed || !this.started) return;
    this.timer?.dispose();
    this.timer = this.workspace.platform.clock.setTimer(() => {
      this.timer = undefined;
      void this.refresh();
    }, REFRESH_DEBOUNCE_MS);
  }

  /** Recompute now. Concurrent calls share the running computation and run once more if events came meanwhile. */
  refresh(): Promise<void> {
    if (this.disposed) return Promise.resolve();
    if (this.running) {
      this.dirty = true;
      return this.running;
    }
    this.running = (async () => {
      try {
        do {
          this.dirty = false;
          await this.compute();
        } while (this.dirty && !this.disposed);
      } catch (error) {
        this.workspace.platform.log.warn(
          `The editor state could not be computed: ${error instanceof Error ? error.message : String(error)}`,
        );
      } finally {
        this.running = undefined;
      }
    })();
    return this.running;
  }

  private async compute(): Promise<void> {
    const graphService = this.workspace.tryGet(ProvenanceGraphServiceKey);
    if (!graphService) {
      this.publish(new Map(), undefined, false);
      return;
    }
    const graph = graphService.graph();
    const stale = new Map<string, StaleReason>();
    const detector = this.workspace.tryGet(StalenessDetectorKey);
    for (const status of detector?.lastKnownStale() ?? [])
      stale.set(status.artifactId, status.reason);

    const entries: { artifact: ArtifactDecl; producerId: string }[] = [];
    for (const producer of graph.producers) {
      for (const artifact of producer.artifacts)
        entries.push({ artifact, producerId: producer.id });
    }
    this.outputPaths = new Set(entries.map((entry) => entry.artifact.path.replaceAll('\\', '/')));

    const views = new Array<ArtifactView | undefined>(entries.length);
    let next = 0;
    const worker = async (): Promise<void> => {
      for (let index = next++; index < entries.length; index = next++) {
        const { artifact, producerId } = entries[index] as (typeof entries)[number];
        const producer = graph.producers.find((candidate) => candidate.id === producerId);
        if (!producer) continue;
        const fingerprint = graph.fingerprints[producerId];
        const isValue = artifact.kind === 'value';
        const [value, superseded] = await Promise.all([
          isValue ? this.valueOf(artifact) : Promise.resolve(undefined),
          isValue ? this.supersededOf(artifact) : Promise.resolve(undefined),
        ]);
        views[index] = {
          id: artifact.id,
          kind: artifact.kind,
          path: artifact.path,
          producerId,
          producerSummary: producerRunSummary(producer),
          inputs: producer.inputs,
          reason: stale.get(artifact.id) ?? 'NONE',
          value,
          fingerprint: fingerprint
            ? { commit: fingerprint.producedAtCommit, producedAt: fingerprint.producedAtIso }
            : undefined,
          superseded,
        };
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, entries.length) }, worker));
    if (this.disposed) return;

    const artifacts = new Map<string, ArtifactView>();
    for (const view of views) if (view && !artifacts.has(view.id)) artifacts.set(view.id, view);
    const rules = await this.ruleContext();
    if (this.disposed) return;
    this.publish(artifacts, rules, true);
  }

  private async ruleContext(): Promise<RuleContext | undefined> {
    try {
      return await this.workspace.tryGet(TextRuleServiceKey)?.context();
    } catch {
      return undefined;
    }
  }

  private publish(
    artifacts: Map<string, ArtifactView>,
    rules: RuleContext | undefined,
    ready: boolean,
  ): void {
    if (this.disposed) return;
    this.current = { version: this.current.version + 1, ready, artifacts, rules };
    for (const listener of [...this.listeners]) {
      try {
        listener(this.current);
      } catch (error) {
        this.workspace.platform.log.warn(
          `An editor listener failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }

  /** The current value of a value artifact, from the cache when its output file has not changed. */
  private async valueOf(artifact: ArtifactDecl): Promise<string | undefined> {
    const fingerprints = this.workspace.tryGet(FingerprintServiceKey);
    if (!fingerprints) return undefined;
    try {
      const stat = await this.workspace.platform.fs.stat(this.workspace.resolve(artifact.path));
      if (!stat) return undefined;
      const stamp = `${stat.mtimeMs}:${stat.size}:${artifact.selector ?? ''}:${artifact.format ?? ''}`;
      const cached = this.values.get(artifact.id);
      if (cached?.stamp === stamp) return cached.value;
      const value = await fingerprints.extractFormattedValue(artifact);
      this.values.set(artifact.id, { stamp, value });
      return value;
    } catch {
      return undefined;
    }
  }

  /** The superseded warning of an artifact that reads an experiment file, or `undefined`. */
  private async supersededOf(artifact: ArtifactDecl): Promise<string | undefined> {
    const path = artifact.path.replaceAll('\\', '/');
    if (!path.startsWith('.acadus/experiments/')) return undefined;
    try {
      const origin = await experimentOriginOf(
        this.workspace.platform.fs,
        this.workspace.root,
        artifact,
      );
      if (!origin) return undefined;
      if (!this.workspace.has(GitHeadKey)) return undefined;
      this.supersession ??= experimentSupersessionOf(this.workspace);
      const superseded = await this.supersession.check(origin);
      return superseded ? supersededMessage(superseded) : undefined;
    } catch {
      return undefined;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.timer?.dispose();
    for (const subscription of this.subscriptions.splice(0)) subscription.dispose();
    this.listeners.clear();
  }
}
