import type { TrajectoryKind, TrajectoryRowData, TrajectorySide } from './protocol';

/** The words a person sees for each kind (core: `EVENT_KIND_LABELS`; a test keeps the two in step). */
export const KIND_LABELS: Readonly<Record<TrajectoryKind, string>> = {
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

/** The kinds in the order the filters list them. */
export const KIND_ORDER: readonly TrajectoryKind[] = [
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
];

/** Codicon names for the kinds. */
export const KIND_ICONS: Readonly<Record<TrajectoryKind, string>> = {
  version: 'versions',
  grounding: 'book',
  session: 'comment-discussion',
  'related-idea': 'lightbulb',
  plan: 'checklist',
  code: 'git-commit',
  experiment: 'beaker',
  run: 'play',
  result: 'graph',
  status: 'pulse',
};

/** The kinds that occur in `events`, in the order of {@link KIND_ORDER}, with how many events each has. */
export function kindCounts(
  events: readonly TrajectoryRowData[],
): { kind: TrajectoryKind; count: number }[] {
  const counts = new Map<TrajectoryKind, number>();
  for (const event of events) counts.set(event.kind, (counts.get(event.kind) ?? 0) + 1);
  return KIND_ORDER.filter((kind) => counts.has(kind)).map((kind) => ({
    kind,
    count: counts.get(kind) ?? 0,
  }));
}

/** The idea versions that events name, ascending. */
export function versionsOf(events: readonly TrajectoryRowData[]): number[] {
  return [
    ...new Set(events.flatMap((event) => (event.version === null ? [] : [event.version]))),
  ].sort((a, b) => a - b);
}

/**
 * The events that stay when the kinds in `hidden` are switched off and, when `version` is given, only the events
 * of that version and those that name none remain (core: `filterTrajectory`).
 */
export function visibleEvents(
  events: readonly TrajectoryRowData[],
  hidden: ReadonlySet<TrajectoryKind>,
  version: number | undefined,
): TrajectoryRowData[] {
  return events.filter(
    (event) =>
      !hidden.has(event.kind) &&
      (version === undefined || event.version === null || event.version === version),
  );
}

function two(value: number): string {
  return String(value).padStart(2, '0');
}

/** `yyyy-MM-dd HH:mm` in the person's time zone, else the text the source gave, else `unknown` (parity item IDX-30). */
export function formatWhen(at: number | null, atText: string): string {
  if (at !== null) {
    const date = new Date(at);
    if (!Number.isNaN(date.getTime())) {
      return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`;
    }
  }
  return atText.trim() === '' ? 'unknown' : atText;
}

/** `Both`, `Knowledge base` or `Project`. */
export function sidesText(sides: readonly TrajectorySide[]): string {
  const kb = sides.includes('kb');
  const project = sides.includes('project');
  if (kb && project) return 'Both';
  return kb ? 'Knowledge base' : 'Project';
}

/** `title: detail`, or the title alone. */
export function whatText(event: Pick<TrajectoryRowData, 'title' | 'detail'>): string {
  return event.detail.trim() === '' ? event.title : `${event.title}: ${event.detail}`;
}

/** The heading line: `<title or id> (<idea id>), <status>, version <n>`. */
export function headingText(state: {
  title: string | null;
  ideaId: string;
  status: string | null;
  currentVersion: number | null;
}): string {
  const version = state.currentVersion === null ? '' : `, version ${state.currentVersion}`;
  const status = state.status === null ? '' : `, ${state.status}`;
  return `${state.title ?? state.ideaId} (${state.ideaId})${status}${version}`;
}
