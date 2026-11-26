/**
 * The kinds of event on an idea's trajectory, in the order that settles events with the same instant: what
 * the idea grew from first (version, grounding, session, related idea), then what was built and run for it
 * (plan, code, experiment, run), then what it showed (result, status). Kotlin: `EventKind`.
 */
export const EVENT_KINDS = [
  'version',
  'grounding',
  'session',
  'related-idea',
  'plan',
  'code',
  'experiment',
  'run',
  'result',
  'status',
] as const;

export type EventKind = (typeof EVENT_KINDS)[number];

/** The words a person sees for each kind. */
export const EVENT_KIND_LABELS: Readonly<Record<EventKind, string>> = {
  version: 'Version',
  grounding: 'Literature',
  session: 'Session',
  'related-idea': 'Related idea',
  plan: 'Plan',
  code: 'Code',
  experiment: 'Experiment',
  run: 'Run',
  result: 'Result',
  status: 'Status',
};

/** The kind named by its wire name, or `undefined`. */
export function eventKindOfWire(text: string | undefined): EventKind | undefined {
  return EVENT_KINDS.find((kind) => kind === text);
}

/** Where an event was seen. An event seen on both sides is one event with both. Kotlin: `Side` (KB, PROJECT). */
export type Side = 'kb' | 'project';

/** The sides in the order the text form prints them: the knowledge base first. */
export const SIDE_ORDER: readonly Side[] = ['kb', 'project'];

/** Where a click on an event can go. The UI decides how each opens; the join only names them. Kotlin: `NavTarget`. */
export type NavTarget =
  /** A page of the knowledge base tab: `paper/<id>`, `x/ideation/result/<id>`, and so on. */
  | { readonly type: 'kb-route'; readonly route: string; readonly label: string }
  /** A file of the project, as a path relative to its root. */
  | { readonly type: 'project-file'; readonly path: string; readonly label: string }
  /** An experiment, shown in the Experiments view. */
  | { readonly type: 'experiment'; readonly id: string; readonly label: string }
  /** The logs of a run, as the Runs view opens them. */
  | { readonly type: 'run-logs'; readonly runId: string; readonly label: string }
  /** The diff of a commit range of the project's repository. */
  | {
      readonly type: 'commit-diff';
      readonly base: string;
      readonly head: string;
      readonly label: string;
    };

export const navKbRoute = (route: string, label: string): NavTarget => ({
  type: 'kb-route',
  route,
  label,
});
export const navProjectFile = (path: string, label: string): NavTarget => ({
  type: 'project-file',
  path,
  label,
});
export const navExperiment = (id: string): NavTarget => ({
  type: 'experiment',
  id,
  label: `Experiments tab: ${id}`,
});
export const navRunLogs = (runId: string): NavTarget => ({
  type: 'run-logs',
  runId,
  label: `Logs of ${runId}`,
});
export const navCommitDiff = (base: string, head: string): NavTarget => ({
  type: 'commit-diff',
  base,
  head,
  label: `Diff ${base.slice(0, 7)}..${head.slice(0, 7)}`,
});

/**
 * One row of the timeline. `at` is milliseconds since the epoch, `null` when the source gave no time that
 * parses; such rows sort last. Plain data, so it goes to a webview as it is. Kotlin: `TrajectoryEvent`.
 */
export interface TrajectoryEvent {
  readonly at: number | null;
  /** The time as the source wrote it. */
  readonly atText: string;
  readonly kind: EventKind;
  readonly title: string;
  readonly detail: string;
  /** The idea version the event is about, when it names one. */
  readonly version: number | null;
  /** The sides that saw it, the knowledge base first. */
  readonly sides: readonly Side[];
  /** The id of what the event is about (implementation, experiment, run, result, plan, idea), when it has one. */
  readonly id: string | null;
  readonly targets: readonly NavTarget[];
  /**
   * The instant the event sorts by: `at`, except for a result, which sorts after the runs it records (see
   * `joinTrajectory`).
   */
  readonly sortAt: number | null;
  readonly inKb: boolean;
  readonly inProject: boolean;
}

/** The joined trajectory of one idea. `notes` say what is missing and why. Kotlin: `Trajectory`. */
export interface Trajectory {
  readonly ideaId: string;
  readonly title: string | null;
  readonly status: string | null;
  readonly currentVersion: number | null;
  readonly events: readonly TrajectoryEvent[];
  readonly notes: readonly string[];
}

/** `events` of `trajectory` whose kind is in `kinds` and whose version equals `version` or names none. */
export function filterTrajectory(
  trajectory: Trajectory,
  kinds?: ReadonlySet<EventKind>,
  version?: number,
): TrajectoryEvent[] {
  return trajectory.events.filter(
    (e) =>
      (kinds === undefined || kinds.has(e.kind)) &&
      (version === undefined || e.version === null || e.version === version),
  );
}

/** One line per event, for a person reading a terminal and for an agent. */
export function trajectoryLines(
  trajectory: Trajectory,
  events: readonly TrajectoryEvent[] = trajectory.events,
): string[] {
  return events.map((e) => {
    const v = e.version !== null ? ` v${e.version}` : '';
    const where = [...e.sides]
      .sort((a, b) => SIDE_ORDER.indexOf(a) - SIDE_ORDER.indexOf(b))
      .join('+');
    return `${e.atText} ${e.kind}${v} [${where}] ${e.title}${e.detail.trim() !== '' ? `: ${e.detail}` : ''}`;
  });
}

/**
 * An ISO-8601 instant in milliseconds since the epoch: `...Z` or an offset date-time, with optional seconds
 * and up to nine fraction digits (kept as a fraction of a millisecond), as `Instant.parse` and
 * `OffsetDateTime.parse` read them. `null` for anything else, so an event with an odd time sorts last.
 */
export function parseEventInstant(text: string | null | undefined): number | null {
  if (text === null || text === undefined || text.trim() === '') return null;
  const match =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:\d{2}(?::\d{2})?)$/i.exec(
      text,
    );
  if (!match) return null;
  const [, y, mo, d, h, mi, s, frac, zone] = match;
  const year = Number(y);
  const month = Number(mo);
  const day = Number(d);
  const hour = Number(h);
  const minute = Number(mi);
  const second = s === undefined ? 0 : Number(s);
  if (month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59) return null;
  const check = new Date(Date.UTC(year, month - 1, day));
  check.setUTCFullYear(year);
  if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  const base = new Date(Date.UTC(2000, month - 1, day, hour, minute, second));
  base.setUTCFullYear(year);
  let ms = base.getTime();
  if (frac !== undefined) ms += Number(`0.${frac}`) * 1000;
  const offset = /^([+-])(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(zone ?? '');
  if (offset) {
    const hours = Number(offset[2]);
    const minutes = Number(offset[3]);
    const seconds = Number(offset[4] ?? 0);
    if (hours > 18 || minutes > 59 || seconds > 59) return null;
    const total = ((hours * 60 + minutes) * 60 + seconds) * 1000;
    ms -= offset[1] === '-' ? -total : total;
  }
  return ms;
}

/** `Instant.toString()` for a time in milliseconds: seconds always, a fraction of three digits when it is not zero. */
export function instantToString(ms: number): string {
  const iso = new Date(ms).toISOString();
  return Math.floor(ms) % 1000 === 0 ? iso.replace('.000Z', 'Z') : iso;
}
