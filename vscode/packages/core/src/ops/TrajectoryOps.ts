import { ToolError } from '../contracts/errors';
import { NO_OPERATION, type Operation } from '../contracts/progress';
import type { AcadusWorkspace } from '../contracts/workspace';
import {
  DiscussResultError,
  DiscussResultServiceKey,
  type DiscussResultInfo,
  EVENT_KINDS,
  type EventKind,
  type NavTarget,
  SIDE_ORDER,
  TrajectoryError,
  TrajectoryServiceKey,
  eventKindOfWire,
  filterTrajectory,
} from '../trajectory';
import { requireAcadusProject } from './support';

/** Kotlin: `TrajectoryEventInfo`. */
export interface TrajectoryEventInfo {
  /** The instant as the source wrote it. */
  at: string;
  kind: string;
  version: number | null;
  /** `knowledge-base`, `project`, or both for an event seen on both sides. */
  seenIn: string[];
  id: string | null;
  title: string;
  detail: string;
  /** Where the event can be opened: `kb:<route>`, `file:<path>`, `experiment:<id>`, `logs:<run id>`, `diff:<base>..<head>`. */
  targets: string[];
}

/** Kotlin: `TrajectoryInfo`. */
export interface TrajectoryInfo {
  ideaId: string;
  title: string | null;
  status: string | null;
  currentVersion: number | null;
  /** What is missing and why: no knowledge base, an idea the project has never seen, no grounding yet. */
  notes: string[];
  /** How many events the idea has before the filters. */
  total: number;
  events: TrajectoryEventInfo[];
  /** True when `events` stops at the limit. */
  truncated: boolean;
}

/** `DiscussResultInfo` with every field of the tool's result; absent values are `null`. Kotlin: `DiscussResultInfo`. */
export interface DiscussResultJson {
  success: boolean;
  message: string;
  resultId: string;
  sessionId: string | null;
  route: string | null;
  seeded: boolean;
  seedSent: boolean;
  estimatedCostUsd: number | null;
  seedText: string;
}

export function discussResultJson(info: DiscussResultInfo): DiscussResultJson {
  return {
    success: info.success,
    message: info.message,
    resultId: info.resultId,
    sessionId: info.sessionId ?? null,
    route: info.route ?? null,
    seeded: info.seeded,
    seedSent: info.seedSent,
    estimatedCostUsd: info.estimatedCostUsd ?? null,
    seedText: info.seedText,
  };
}

/** The most events one call returns. */
export const MAX_TRAJECTORY_EVENTS = 500;
const RESULT_ID = /^result-[a-z0-9-]+$/;

/** `kb:<route>`, `file:<path>`, `experiment:<id>`, `logs:<run id>` or `diff:<base>..<head>`. Kotlin: `TrajectoryOps.targetText`. */
export function targetText(target: NavTarget): string {
  switch (target.type) {
    case 'kb-route':
      return `kb:${target.route}`;
    case 'project-file':
      return `file:${target.path}`;
    case 'experiment':
      return `experiment:${target.id}`;
    case 'run-logs':
      return `logs:${target.runId}`;
    case 'commit-diff':
      return `diff:${target.base}..${target.head}`;
  }
}

/** The plain logic behind `acadus_idea_trajectory` and `acadus_discuss_result`. Kotlin: `TrajectoryOps`. */
export class TrajectoryOps {
  constructor(private readonly workspace: AcadusWorkspace) {}

  private get discuss() {
    return this.workspace.get(DiscussResultServiceKey);
  }

  /** The kinds named in `kinds` (comma separated), or `undefined` for none. An unknown name is refused with the choices. */
  static parseKinds(kinds: string): Set<EventKind> | undefined {
    const wanted = kinds
      .split(',')
      .map((k) => k.trim())
      .filter((k) => k !== '')
      .map((k) => {
        const kind = eventKindOfWire(k);
        if (kind === undefined) {
          throw new ToolError(`Unknown event kind '${k}'. Use any of: ${EVENT_KINDS.join(', ')}.`);
        }
        return kind;
      });
    return wanted.length > 0 ? new Set(wanted) : undefined;
  }

  async trajectory(
    ideaId: string,
    kinds: string,
    version: number,
    limit: number,
    operation: Operation = NO_OPERATION,
  ): Promise<TrajectoryInfo> {
    await requireAcadusProject(this.workspace);
    const wanted = TrajectoryOps.parseKinds(kinds);
    let loaded;
    try {
      loaded = await this.workspace.get(TrajectoryServiceKey).load(ideaId, operation);
    } catch (error) {
      if (error instanceof TrajectoryError) {
        throw new ToolError(error.message || 'The trajectory could not be read.');
      }
      throw error;
    }
    const shown = filterTrajectory(loaded, wanted, version > 0 ? version : undefined);
    const cap = Math.min(Math.max(limit, 1), MAX_TRAJECTORY_EVENTS);
    return {
      ideaId: loaded.ideaId,
      title: loaded.title,
      status: loaded.status,
      currentVersion: loaded.currentVersion,
      notes: [...loaded.notes],
      total: loaded.events.length,
      events: shown.slice(0, cap).map((e) => ({
        at: e.atText,
        kind: e.kind,
        version: e.version,
        seenIn: [...e.sides]
          .sort((a, b) => SIDE_ORDER.indexOf(a) - SIDE_ORDER.indexOf(b))
          .map((side) => (side === 'kb' ? 'knowledge-base' : 'project')),
        id: e.id,
        title: e.title,
        detail: e.detail,
        targets: e.targets.map(targetText),
      })),
      truncated: shown.length > cap,
    };
  }

  async start(resultId: string, operation: Operation = NO_OPERATION): Promise<DiscussResultInfo> {
    await requireAcadusProject(this.workspace);
    return this.guarded(() =>
      this.discuss.start({ resultId: this.cleanResult(resultId) }, operation),
    );
  }

  async seedText(resultId: string): Promise<string> {
    await requireAcadusProject(this.workspace);
    return this.guarded(() => this.discuss.seedText({ resultId: this.cleanResult(resultId) }));
  }

  estimate(
    session: string,
    seed: string,
    operation: Operation = NO_OPERATION,
  ): Promise<number | undefined> {
    return this.discuss.estimate(session, seed, operation);
  }

  /** Sends the seed as a turn; `null` when it went through, else why not. */
  async send(
    session: string,
    seed: string,
    operation: Operation = NO_OPERATION,
  ): Promise<string | null> {
    const res = await this.guarded(() => this.discuss.sendSeed(session, seed, operation));
    return res.ok ? null : res.failureMessage();
  }

  problem(): Promise<string | undefined> {
    return this.discuss.problem();
  }

  private cleanResult(id: string): string {
    const clean = id.trim();
    if (!RESULT_ID.test(clean)) {
      throw new ToolError(
        "'resultId' is the id of a result in the knowledge base, like result-triage-cut-latency-q7m2xa.",
      );
    }
    return clean;
  }

  private async guarded<T>(block: () => Promise<T>): Promise<T> {
    try {
      return await block();
    } catch (error) {
      if (error instanceof DiscussResultError) {
        throw new ToolError(error.message || 'The session could not be started.');
      }
      throw error;
    }
  }
}
