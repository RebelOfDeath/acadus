import type { ImplementationRecord } from '../model';
import {
  type JsonObject,
  asObject,
  booleanOrNull,
  contentOrNull,
  intOrNull,
  objectsOf,
} from '../kb/jsonAccess';
import { type ProjectSide, isAggregateRun, isProjectSideEmpty } from './ProjectSide';
import {
  EVENT_KINDS,
  type EventKind,
  type NavTarget,
  type Side,
  type Trajectory,
  type TrajectoryEvent,
  navCommitDiff,
  navExperiment,
  navKbRoute,
  navProjectFile,
  navRunLogs,
  parseEventInstant,
} from './TrajectoryModel';

/** The note shown when no knowledge base answered at all. */
export const NO_KB_NOTE =
  'No knowledge base is connected for this project, so only what the project holds is shown.';

const PAPER_ID = /^[a-z]+[0-9]{4}[a-z0-9]*-[a-z0-9]{6}$/;

const str = (o: JsonObject, key: string): string | undefined => contentOrNull(o[key]);
const int = (o: JsonObject, key: string): number | undefined => intOrNull(o[key]);
const bool = (o: JsonObject, key: string): boolean => booleanOrNull(o[key]) === true;
const short = (commit: string | null | undefined): string => (commit ?? '').slice(0, 7);

function event(
  at: string | undefined,
  atMs: number | null,
  kind: EventKind,
  title: string,
  detail: string,
  version: number | null,
  sides: readonly Side[],
  id: string | null,
  targets: readonly NavTarget[],
  sortAt: number | null = atMs,
): TrajectoryEvent {
  return {
    at: atMs,
    atText: at ?? '',
    kind,
    title,
    detail,
    version,
    sides,
    id,
    targets,
    sortAt,
    inKb: sides.includes('kb'),
    inProject: sides.includes('project'),
  };
}

function kbEvent(
  e: JsonObject,
  kind: EventKind,
  title: string,
  detail: string,
  version: number | null,
  id: string | null,
  targets: readonly NavTarget[],
): TrajectoryEvent {
  const at = str(e, 'at');
  return event(at, parseEventInstant(at), kind, title, detail, version, ['kb'], id, targets);
}

/** The page of the knowledge base tab that shows a grounding target: a claim opens its paper, a paper itself, else a concept. */
export function groundingRoute(target: string): string {
  if (target.includes('#')) return `paper/${target.slice(0, target.indexOf('#'))}`;
  if (PAPER_ID.test(target)) return `paper/${target}`;
  return `concept/${target}`;
}

function grounding(e: JsonObject): TrajectoryEvent {
  const target = str(e, 'target') ?? '';
  const local = (str(e, 'layer') ?? 'local') === 'local';
  const by = str(e, 'by');
  return kbEvent(
    e,
    'grounding',
    `${str(e, 'relation') ?? ''} ${target}`,
    `"${str(e, 'evidence') ?? ''}"${by !== undefined ? ` (accepted by ${by})` : ''}`,
    null,
    target,
    local && target !== ''
      ? [
          navKbRoute(
            groundingRoute(target),
            target.includes('#') ? 'Paper of the claim' : 'Open in the knowledge base',
          ),
        ]
      : [],
  );
}

function session(e: JsonObject): TrajectoryEvent {
  const id = str(e, 'session') ?? '';
  const turns = objectsOf(e['turns'])
    .map((t) => int(t, 'n'))
    .filter((n): n is number => n !== undefined);
  const missing = bool(e, 'missing');
  const first = turns[0];
  return kbEvent(
    e,
    'session',
    `Session ${str(e, 'title') ?? id}`,
    missing
      ? 'the session record is gone'
      : `cites turn${turns.length === 1 ? '' : 's'} ${turns.join(', ')}`,
    null,
    id,
    missing
      ? []
      : [
          navKbRoute(
            `x/ideation/session/${id}${first !== undefined ? `?turn=${first}` : ''}`,
            'Session in the knowledge base',
          ),
        ],
  );
}

function related(e: JsonObject): TrajectoryEvent {
  const other = str(e, 'idea') ?? '';
  const ancestor = str(e, 'direction') === 'ancestor';
  const relations = (Array.isArray(e['relations']) ? e['relations'] : [])
    .map((r) => contentOrNull(r))
    .filter((r): r is string => r !== undefined)
    .join(', ');
  const missing = bool(e, 'missing');
  const local = (str(e, 'layer') ?? 'local') === 'local' && !missing;
  const status = str(e, 'status');
  return kbEvent(
    e,
    'related-idea',
    `${ancestor ? 'Derives from ' : 'Led to '}${str(e, 'title') ?? other}`,
    [
      relations !== '' ? relations : undefined,
      status !== undefined ? `status ${status}` : undefined,
      missing ? 'the idea is gone' : undefined,
    ]
      .filter((p): p is string => p !== undefined)
      .join('; '),
    int(e, 'version') ?? null,
    other,
    local ? [navKbRoute(`x/ideation/idea/${other}`, 'Idea in the knowledge base')] : [],
  );
}

function result(e: JsonObject, projectExperiments: ReadonlySet<string>): TrajectoryEvent {
  const id = str(e, 'result') ?? '';
  const runs = objectsOf(e['runs']);
  const failed = runs.filter((r) => bool(r, 'failed')).length;
  const dirty = runs.filter((r) => bool(r, 'dirty')).length;
  const experiment = asObject(e['experiment']);
  const experimentId = experiment ? str(experiment, 'id') : undefined;
  const flags = [
    failed > 0 ? `${failed} failed` : undefined,
    dirty > 0 ? `${dirty} dirty` : undefined,
  ].filter((f): f is string => f !== undefined);
  const detail = [
    str(e, 'statement'),
    `${runs.length} run${runs.length === 1 ? '' : 's'}${flags.length > 0 ? ` (${flags.join(', ')})` : ''}`,
    experiment
      ? `experiment ${experimentId}, ${int(experiment, 'configurations') ?? 0} configurations`
      : undefined,
    bool(e, 'orphaned') ? 'orphaned' : undefined,
  ]
    .filter((p): p is string => p !== undefined)
    .join('; ');
  const targets: NavTarget[] = [
    navKbRoute(`x/ideation/result/${id}`, 'Result in the knowledge base'),
  ];
  if (experimentId !== undefined && projectExperiments.has(experimentId))
    targets.push(navExperiment(experimentId));
  return kbEvent(
    e,
    'result',
    `Result ${id}: ${str(e, 'outcome') ?? ''}`,
    detail,
    int(e, 'version') ?? null,
    id,
    targets,
  );
}

function implementation(r: ImplementationRecord, kbEvents: readonly JsonObject[]): TrajectoryEvent {
  const ranges: { base: string | undefined; head: string | undefined }[] = [];
  for (const e of kbEvents) {
    const base = str(e, 'base_commit');
    const head = str(e, 'head_commit');
    if (!ranges.some((x) => x.base === base && x.head === head)) ranges.push({ base, head });
  }
  const results: string[] = [];
  for (const e of kbEvents) {
    for (const x of Array.isArray(e['results']) ? e['results'] : []) {
      const text = contentOrNull(x);
      if (text !== undefined && !results.includes(text)) results.push(text);
    }
  }
  const runCount = kbEvents.reduce((sum, e) => sum + (int(e, 'run_count') ?? 0), 0);
  const checks = r.checks.map((c) => `${c.check} ${c.status}`).join(', ');
  const others = ranges.filter((x) => x.base !== r.base_commit || x.head !== r.head_commit);
  const detail = [
    r.state,
    `branch ${r.branch}`,
    r.head_commit !== null
      ? `${short(r.base_commit)}..${short(r.head_commit)}`
      : `from ${short(r.base_commit)}`,
    `plan ${r.plan}`,
    checks !== '' ? checks : undefined,
    kbEvents.length > 0
      ? `behind ${runCount} run${runCount === 1 ? '' : 's'} in ${results.join(', ')}`
      : undefined,
    others.length > 0
      ? `the knowledge base also saw ${others.map((x) => `${short(x.base)}..${short(x.head)}`).join(', ')}`
      : undefined,
  ]
    .filter((p): p is string => p !== undefined)
    .join('; ');
  const targets: NavTarget[] = [
    navProjectFile(`.acadus/implementations/${r.id}.json`, 'Implementation record'),
  ];
  if (r.head_commit !== null) targets.push(navCommitDiff(r.base_commit, r.head_commit));
  targets.push(navProjectFile(`.acadus/plans/${r.plan}.md`, 'Plan file'));
  return event(
    r.created_at,
    parseEventInstant(r.created_at),
    'code',
    `Implementation ${r.id}`,
    detail,
    r.idea.version,
    kbEvents.length === 0 ? ['project'] : ['kb', 'project'],
    r.id,
    targets,
  );
}

function kbOnlyCode(events: readonly JsonObject[]): TrajectoryEvent {
  let first = events[0] as JsonObject;
  for (const e of events) {
    if (
      (parseEventInstant(str(e, 'at')) ?? Infinity) <
      (parseEventInstant(str(first, 'at')) ?? Infinity)
    )
      first = e;
  }
  const id = str(first, 'implementation') ?? '';
  const results: string[] = [];
  for (const e of events) {
    for (const x of Array.isArray(e['results']) ? e['results'] : []) {
      const text = contentOrNull(x);
      if (text !== undefined && !results.includes(text)) results.push(text);
    }
  }
  const ranges: string[] = [];
  for (const e of events) {
    const range = `${short(str(e, 'base_commit'))}..${short(str(e, 'head_commit'))}`;
    if (!ranges.includes(range)) ranges.push(range);
  }
  const versionText = /@([0-9]+)$/.exec(str(first, 'idea_ref') ?? '')?.[1];
  const version = versionText === undefined ? null : (intOrNull(versionText) ?? null);
  const targets: NavTarget[] = [];
  for (const e of events) {
    const base = str(e, 'base_commit');
    const head = str(e, 'head_commit');
    if (base !== undefined && head !== undefined) targets.push(navCommitDiff(base, head));
  }
  const runs = events.reduce((sum, e) => sum + (int(e, 'run_count') ?? 0), 0);
  return kbEvent(
    first,
    'code',
    `Implementation ${id}`,
    `plan ${str(first, 'plan') ?? ''}; ${ranges.join(', ')}; behind ${runs} runs in ${results.join(', ')}; the project has no record of it`,
    version,
    id,
    targets,
  );
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareEvents(a: TrajectoryEvent, b: TrajectoryEvent): number {
  if (a.sortAt !== b.sortAt) {
    if (a.sortAt === null) return 1;
    if (b.sortAt === null) return -1;
    if (a.sortAt !== b.sortAt) return a.sortAt < b.sortAt ? -1 : 1;
  }
  return (
    EVENT_KINDS.indexOf(a.kind) - EVENT_KINDS.indexOf(b.kind) ||
    compareText(a.id ?? '', b.id ?? '') ||
    compareText(a.title, b.title)
  );
}

/**
 * Joins what acadus-kb returns for an idea (`ideation trajectory`) with what the project holds, by idea id
 * and version, into one list of events sorted by instant. Kotlin: `TrajectoryJoin.join`.
 *
 * Rules:
 * - Every KB event becomes one event of its own kind, except `code`, which is merged with the project's
 *   implementation record of the same id (see below).
 * - Every plan of the project that names the idea is a `plan` event at its `created_at`; every
 *   implementation record that names it is a `code` event at its `created_at`; every experiment file whose
 *   `tests` names it is an `experiment` event (at the start of its last invocation, else its first run, else
 *   the file's time); every run record whose `tests` names it is a `run` event at the record's `timestamp`.
 * - One event per thing: a KB `code` event and the project's record with the same implementation id are one
 *   event (dated by the project's `created_at`, which is the real time of the work, since acadus-kb can only
 *   date it at its earliest run), enriched with the KB's commit ranges, results, and run count. An experiment
 *   that a KB result names, and a run that a KB result cites (`acadus:<project>/<producer>/<run id>`), keep
 *   their project event and gain the KB side and the result's id. A run seen only in a KB result is part of
 *   that result's event.
 * - Sorting: by instant, then by kind order, then by id. An event whose time does not parse sorts last.
 *   acadus-kb dates a result to the second, and the experiment's aggregate record is made just before it,
 *   within that second, so a result sorts at the latest of its own time, the runs it cites, and the project's
 *   runs of the experiment it records. Its displayed time stays the one acadus-kb gave.
 */
export function joinTrajectory(
  ideaId: string,
  kb: JsonObject | undefined,
  kbNote: string | undefined,
  project: ProjectSide,
): Trajectory {
  const notes: string[] = [];
  const idea = asObject(kb?.['idea']);
  const kbEvents = objectsOf(kb?.['events']);
  if (kb === undefined) notes.push(kbNote ?? NO_KB_NOTE);
  const kbOwnNote = kb ? str(kb, 'note') : undefined;
  if (kbOwnNote !== undefined) notes.push(kbOwnNote);
  if (isProjectSideEmpty(project)) {
    notes.push('The project holds no plan, implementation, experiment, or run for this idea.');
  }

  const results = kbEvents.filter((e) => str(e, 'kind') === 'result');
  const citedRuns = new Map<string, string[]>();
  const experimentsInResults = new Map<string, string[]>();
  for (const r of results) {
    const rid = str(r, 'result') ?? '';
    for (const run of objectsOf(r['runs'])) {
      const ref = str(run, 'ref');
      if (ref === undefined) continue;
      const key = ref.slice(ref.lastIndexOf('/') + 1);
      citedRuns.set(key, [...(citedRuns.get(key) ?? []), rid]);
    }
    const experimentId = asObject(r['experiment'])
      ? str(asObject(r['experiment']) as JsonObject, 'id')
      : undefined;
    if (experimentId !== undefined) {
      experimentsInResults.set(experimentId, [
        ...(experimentsInResults.get(experimentId) ?? []),
        rid,
      ]);
    }
  }

  const events: TrajectoryEvent[] = [];
  const projectExperiments = new Set(project.experiments.map((x) => x.id));
  const latestRun = new Map<string | null, number>();
  for (const r of project.runs) {
    if (r.at === null) continue;
    const current = latestRun.get(r.experimentId);
    if (current === undefined || r.at > current) latestRun.set(r.experimentId, r.at);
  }
  const runInstant = new Map<string, number>();
  for (const r of project.runs)
    if (r.at !== null && !runInstant.has(r.runId)) runInstant.set(r.runId, r.at);
  const codeByImpl = new Map<string, JsonObject[]>();
  for (const e of kbEvents.filter((x) => str(x, 'kind') === 'code')) {
    const key = str(e, 'implementation') ?? '';
    codeByImpl.set(key, [...(codeByImpl.get(key) ?? []), e]);
  }

  for (const e of kbEvents) {
    switch (str(e, 'kind')) {
      case 'version': {
        const by = str(e, 'by');
        events.push(
          kbEvent(
            e,
            'version',
            `Version ${int(e, 'version')} (${str(e, 'type') ?? ''})`,
            (str(e, 'statement') ?? '') + (by !== undefined ? ` (by ${by})` : ''),
            int(e, 'version') ?? null,
            str(e, 'version') ?? null,
            [navKbRoute(`x/ideation/idea/${ideaId}`, 'Idea in the knowledge base')],
          ),
        );
        break;
      }
      case 'grounding':
        events.push(grounding(e));
        break;
      case 'session':
        events.push(session(e));
        break;
      case 'related-idea':
        events.push(related(e));
        break;
      case 'result': {
        const ev = result(e, projectExperiments);
        const experiment = asObject(e['experiment']);
        const experimentId = experiment ? str(experiment, 'id') : undefined;
        const cited = objectsOf(e['runs'])
          .map((r) => str(r, 'ref'))
          .filter((ref): ref is string => ref !== undefined)
          .map((ref) => runInstant.get(ref.slice(ref.lastIndexOf('/') + 1)))
          .filter((t): t is number => t !== undefined);
        const own = experimentId !== undefined ? latestRun.get(experimentId) : undefined;
        const candidates = [...cited, ...(own !== undefined ? [own] : [])];
        const bound = candidates.length > 0 ? Math.max(...candidates) : undefined;
        events.push(
          bound !== undefined && ev.at !== null && bound > ev.at ? { ...ev, sortAt: bound } : ev,
        );
        break;
      }
      case 'status': {
        const detail = [
          str(e, 'previous') !== undefined ? `was ${str(e, 'previous')}` : undefined,
          str(e, 'note'),
          str(e, 'rationale'),
        ]
          .filter((p): p is string => p !== undefined)
          .join('; ');
        events.push(
          kbEvent(
            e,
            'status',
            `Status proposal ${str(e, 'outcome') ?? ''}: ${str(e, 'status') ?? ''}`,
            detail,
            null,
            str(e, 'proposal') ?? null,
            [],
          ),
        );
        break;
      }
      default:
        // `code` is merged below, by implementation id.
        break;
    }
  }

  for (const p of project.plans) {
    events.push(
      event(
        p.createdAt,
        parseEventInstant(p.createdAt),
        'plan',
        `Plan ${p.id}: ${p.title}`,
        `${p.status}${p.approvedBy !== null ? `, approved by ${p.approvedBy}` : ''}`,
        p.idea.version,
        ['project'],
        p.id,
        [navProjectFile(`.acadus/plans/${p.id}.md`, 'Plan file')],
      ),
    );
  }

  const recordIds = new Set(project.implementations.map((r) => r.id));
  for (const r of project.implementations)
    events.push(implementation(r, codeByImpl.get(r.id) ?? []));
  for (const [key, list] of codeByImpl) if (!recordIds.has(key)) events.push(kbOnlyCode(list));

  for (const x of project.experiments) {
    const inResults = experimentsInResults.get(x.id) ?? [];
    const counts =
      x.planned !== null
        ? `${x.finished} of ${x.planned} runs finished`
        : `${x.finished} runs finished`;
    const mine = x.tests.find((t) => t.idea === ideaId);
    events.push(
      event(
        x.atText,
        x.at,
        'experiment',
        `Experiment ${x.id}`,
        [
          `tests ${x.tests.map(formatExpTest).join(', ')}`,
          x.producer !== null ? `producer ${x.producer}` : undefined,
          counts,
          inResults.length > 0 ? `recorded in ${inResults.join(', ')}` : undefined,
        ]
          .filter((p): p is string => p !== undefined)
          .join('; '),
        mine?.version ?? null,
        inResults.length === 0 ? ['project'] : ['kb', 'project'],
        x.id,
        [navExperiment(x.id), navProjectFile(x.path, 'Experiment file')],
      ),
    );
  }

  for (const r of project.runs) {
    const cited = citedRuns.get(r.runId) ?? [];
    const mine = r.tests.find((t) => t.idea === ideaId);
    const exit = r.exitCode !== null && r.exitCode !== 0 ? ` (exit ${r.exitCode})` : '';
    events.push(
      event(
        r.atText,
        r.at,
        'run',
        `${isAggregateRun(r) ? 'Aggregate ' : 'Run '}${r.runId}`,
        [
          r.state + exit,
          r.experimentId !== null ? `experiment ${r.experimentId}` : undefined,
          r.params ?? undefined,
          r.seed !== null ? `seed ${r.seed}` : undefined,
          cited.length > 0 ? `cited by ${cited.join(', ')}` : undefined,
        ]
          .filter((p): p is string => p !== undefined)
          .join('; '),
        mine?.version ?? null,
        cited.length === 0 ? ['project'] : ['kb', 'project'],
        r.runId,
        [navRunLogs(r.runId)],
      ),
    );
  }

  return {
    ideaId,
    title: idea ? (str(idea, 'title') ?? null) : null,
    status: idea ? (str(idea, 'status') ?? null) : null,
    currentVersion: idea ? (int(idea, 'version') ?? null) : null,
    events: events.sort(compareEvents),
    notes,
  };
}

function formatExpTest(t: { idea: string; version: number; kb: string | null }): string {
  // Kotlin prints the data class: `ExpTest.toString()` is overridden in the plugin to `idea@version`.
  return `${t.idea}@${t.version}`;
}
