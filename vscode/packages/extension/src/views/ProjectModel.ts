import {
  ProvenanceGraphServiceKey,
  StalenessDetectorKey,
  type AcadusWorkspace,
  type Disposable,
  type ManifestProblem,
  type ProvenanceGraph,
  type StaleStatus,
} from '@acadus/core';
import type { FactsPort, KnowledgeBaseFacts } from './ports';

export interface ProjectFacts {
  /** `undefined` while unknown. */
  readonly pdfCurrent: boolean | undefined;
  readonly knowledgeBase: KnowledgeBaseFacts | undefined;
}

/** What Overview, Provenance and Issues show, computed once and given to all three (parity item PRV-37). */
export interface ProjectSnapshot {
  readonly name: string;
  readonly root: string;
  readonly graph: ProvenanceGraph;
  readonly problems: readonly ManifestProblem[];
  readonly stale: readonly StaleStatus[];
  readonly facts: ProjectFacts;
  /** `false` for the first snapshot, which uses the last known staleness and no facts. */
  readonly live: boolean;
}

/** How long a burst of events is collected before the views are recomputed (parity item XC-32). */
export const REFRESH_DELAY_MS = 150;

const EMPTY_GRAPH: ProvenanceGraph = { producers: [], bindings: [], fingerprints: {} };

/**
 * The state of one project for the sidebar views. It listens to the events that change what the views show,
 * collects a burst for 150 ms, and then computes the staleness once and the facts once, so ten saves in a row
 * cost one recomputation and the three views show the same numbers. It never polls, and it never computes on
 * the first call: `snapshot` is the last known state at once and `refresh` brings the live one.
 */
export class ProjectModel implements Disposable {
  private current: ProjectSnapshot;
  private readonly listeners = new Set<(snapshot: ProjectSnapshot) => void>();
  private readonly subscriptions: Disposable[] = [];
  private timer: Disposable | undefined;
  private running: Promise<void> | undefined;
  private again = false;
  private disposed = false;
  /** How many live computations ran. For tests and for the log. */
  computations = 0;

  constructor(
    private readonly workspace: AcadusWorkspace,
    private readonly facts: FactsPort,
    private readonly log: { warn(message: string): void },
  ) {
    this.current = this.fromLastKnown();
    const events = workspace.platform.events;
    const schedule = () => this.schedule();
    for (const name of [
      'graphRebuilt',
      'stalenessUpdated',
      'propagationCompleted',
      'pdfStateChanged',
      'knowledgeBaseChanged',
    ] as const) {
      this.subscriptions.push(events.on(name, schedule));
    }
  }

  get snapshot(): ProjectSnapshot {
    return this.current;
  }

  /** Listen for a new snapshot. Returns the unsubscribe. */
  onDidChange(listener: (snapshot: ProjectSnapshot) => void): Disposable {
    this.listeners.add(listener);
    return { dispose: () => void this.listeners.delete(listener) };
  }

  /** Ask for a recomputation after the debounce. Many calls in the delay make one computation. */
  schedule(): void {
    if (this.disposed) return;
    this.timer?.dispose();
    this.timer = this.workspace.platform.clock.setTimer(() => {
      this.timer = undefined;
      void this.run();
    }, REFRESH_DELAY_MS);
  }

  /** Compute now, joining a computation that is already running, and resolve when the snapshot is current. */
  async refreshNow(): Promise<void> {
    this.timer?.dispose();
    this.timer = undefined;
    await this.run();
  }

  dispose(): void {
    this.disposed = true;
    this.timer?.dispose();
    for (const subscription of this.subscriptions.splice(0)) subscription.dispose();
    this.listeners.clear();
  }

  private run(): Promise<void> {
    if (this.running) {
      // Something changed while computing: compute once more afterwards.
      this.again = true;
      return this.running;
    }
    this.running = this.compute().finally(() => {
      this.running = undefined;
      if (this.again && !this.disposed) {
        this.again = false;
        void this.run();
      }
    });
    return this.running;
  }

  private async compute(): Promise<void> {
    const detector = this.workspace.tryGet(StalenessDetectorKey);
    this.computations++;
    try {
      const stale = detector ? await detector.allStale() : [];
      const [pdfCurrent, knowledgeBase] = await Promise.all([
        this.facts.pdfCurrent().catch(() => undefined),
        this.facts.knowledgeBase().catch(() => undefined),
      ]);
      if (this.disposed) return;
      this.publish({
        ...this.fromLastKnown(),
        stale,
        facts: { pdfCurrent, knowledgeBase },
        live: true,
      });
    } catch (error) {
      this.log.warn(
        `Could not recompute the project state: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private fromLastKnown(): ProjectSnapshot {
    const graphService = this.workspace.tryGet(ProvenanceGraphServiceKey);
    const detector = this.workspace.tryGet(StalenessDetectorKey);
    return {
      name: this.workspace.name,
      root: this.workspace.root,
      graph: graphService?.graph() ?? EMPTY_GRAPH,
      problems: graphService?.problems() ?? [],
      stale: detector?.lastKnownStale() ?? [],
      facts: { pdfCurrent: undefined, knowledgeBase: undefined },
      live: false,
    };
  }

  private publish(snapshot: ProjectSnapshot): void {
    this.current = snapshot;
    for (const listener of [...this.listeners]) {
      try {
        listener(snapshot);
      } catch (error) {
        this.log.warn(
          `A view failed to update: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }
}
