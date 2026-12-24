import type { StaleStatus } from '../model/provenance';
import type { Disposable } from './disposable';

/**
 * The events of one workspace. Replaces the Kotlin message bus topic `AcadusEvents` (`graphRebuilt`,
 * `stalenessChanged`, `propagationCompleted`, `runsChanged`, `experimentsChanged`, `pdfStateChanged`,
 * `knowledgeBaseChanged`, `compilationFailed`) and adds the events the IDE got from its own platform
 * (virtual file system changes, settings changes, git repository changes).
 *
 * A payload of `void` means the event carries nothing. Payloads are plain data.
 */
export interface AcadusEventMap {
  /**
   * Files under the project root changed on disk or in an editor. Paths are relative to the project
   * root with `/`. The extension coalesces bursts, so one event can carry many paths. Core's own
   * writes under `.acadus/` also arrive here; handlers must tolerate seeing their own writes.
   */
  filesChanged: { paths: readonly string[] };
  /** `.acadus/manifest.yaml` was created, changed or deleted. */
  manifestChanged: void;
  /** `.acadus/acadus.conf` or `~/.acadus/acadus.conf` changed (Kotlin: `AcadusConfig.invalidate`). */
  configChanged: { layer: 'project' | 'user' };
  /** The provenance graph was rebuilt (Kotlin: `graphRebuilt`). */
  graphRebuilt: void;
  /** Staleness was recomputed (Kotlin: `stalenessChanged`). Carries every artifact that is not fresh. */
  stalenessUpdated: { statuses: readonly StaleStatus[] };
  /** A propagation (regenerate, propagate from outputs) finished (Kotlin: `propagationCompleted`). */
  propagationCompleted: void;
  /** A run was created. */
  runStarted: { runId: string; producerId: string; runner: string };
  /** A run changed state or reported something worth showing. */
  runProgress: { runId: string; producerId: string; state: string; message?: string };
  /** A run ended: `state` is `finished`, `failed`, `cancelled` or `lost`. */
  runFinished: { runId: string; producerId: string; state: string; exitCode?: number | null };
  /** Some run record changed; views that list runs reload (Kotlin: `runsChanged`). Broader than the three above. */
  runsChanged: void;
  /** An experiment started, changed or ended (Kotlin: `experimentsChanged`). */
  experimentsChanged: { experimentId?: string };
  /** A LaTeX compile began. */
  compileStarted: { rootFile: string };
  /** A LaTeX compile ended. `log` is set on failure (Kotlin: `compilationFailed(log)`). */
  compileFinished: { rootFile: string; success: boolean; pdfPath?: string | null; log?: string };
  /** The PDF's currency changed: compiled, or sources changed since (Kotlin: `pdfStateChanged`). */
  pdfStateChanged: void;
  /** The knowledge base was created, linked or reconnected (Kotlin: `knowledgeBaseChanged`). */
  knowledgeBaseChanged: void;
  /** An implementation record or plan changed. */
  implementationChanged: { id?: string };
  /** Pending rewrites were added, applied or dropped. */
  rewritesChanged: void;
  /** A person accepted text rules, or rules were added to the manuscript. */
  rulesChanged: void;
  /** A comment on the manuscript was written. */
  commentsChanged: void;
  /** Acadus settings changed. `keys` are setting keys such as `acadus.latex.engine`. */
  settingsChanged: { keys: readonly string[] };
  /** The project's git repository changed (HEAD, branch, index). Kotlin: `GitRepository.GIT_REPO_CHANGE`. */
  gitChanged: void;
}

export type AcadusEventName = keyof AcadusEventMap;
export type AcadusEventPayload<K extends AcadusEventName> = AcadusEventMap[K];

/** The arguments of `emit` for event `K`: none when the payload is `void`. */
export type EmitArgs<K extends AcadusEventName> = AcadusEventMap[K] extends void
  ? []
  : [payload: AcadusEventMap[K]];

/**
 * A typed in-process event bus, one per workspace.
 *
 * Delivery rules: synchronous, in subscription order; a listener that throws is logged and does not stop
 * the others or the emitter; a listener added during delivery gets the next event, not the current one;
 * emitting after `dispose` is ignored. Listeners must not block: start async work and return.
 */
export interface EventBus {
  emit<K extends AcadusEventName>(name: K, ...payload: EmitArgs<K>): void;
  on<K extends AcadusEventName>(
    name: K,
    listener: (payload: AcadusEventMap[K]) => void,
  ): Disposable;
  /** Like `on`, removed after the first event. */
  once<K extends AcadusEventName>(
    name: K,
    listener: (payload: AcadusEventMap[K]) => void,
  ): Disposable;
}
