import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import type { FileSystem } from '../contracts';
import {
  type ExpTest,
  type ImplementationRecord,
  type ProducerTest,
  deriveRunState,
} from '../model';
import { instantToString, parseInstant } from './TrajectoryModel';
import {
  type JsonObject,
  asObject,
  contentOrNull,
  intOrNull,
  isObject,
  scalarText,
  parseJsonObject,
} from '../kb/jsonAccess';

/** A plan of the project, with the little the timeline needs from it. Kotlin: `Plan` (the parts the join reads). */
export interface TrajectoryPlan {
  readonly id: string;
  readonly idea: { readonly idea: string; readonly version: number; readonly kb: string | null };
  readonly status: string;
  readonly createdAt: string;
  readonly approvedBy: string | null;
  readonly title: string;
}

/** An experiment file that tests the idea, with the little the timeline needs from it and from its state file. */
export interface ExperimentFact {
  readonly id: string;
  /** Project-relative path of `.acadus/experiments/<id>.yaml`. */
  readonly path: string;
  readonly tests: readonly ExpTest[];
  readonly at: number | null;
  readonly atText: string;
  readonly producer: string | null;
  readonly planned: number | null;
  readonly finished: number;
  readonly runs: number;
}

/** A run record that names the idea in its `tests`. */
export interface RunFact {
  readonly runId: string;
  readonly producerId: string;
  readonly at: number | null;
  readonly atText: string;
  readonly state: string;
  readonly exitCode: number | null;
  readonly experimentId: string | null;
  readonly tests: readonly ProducerTest[];
  readonly commit: string | null;
  readonly params: string | null;
  readonly seed: number | null;
}

/** The run `acadus-exp experiment aggregate` records for an experiment's summary. */
export function isAggregateRun(run: Pick<RunFact, 'producerId'>): boolean {
  return run.producerId.endsWith('-aggregate');
}

/** Everything the project holds about one idea, whatever its version. Kotlin: `ProjectSide`. */
export interface ProjectSide {
  readonly plans: readonly TrajectoryPlan[];
  readonly implementations: readonly ImplementationRecord[];
  readonly experiments: readonly ExperimentFact[];
  readonly runs: readonly RunFact[];
}

export const EMPTY_PROJECT_SIDE: ProjectSide = Object.freeze({
  plans: [],
  implementations: [],
  experiments: [],
  runs: [],
});

export function isProjectSideEmpty(side: ProjectSide): boolean {
  return (
    side.plans.length === 0 &&
    side.implementations.length === 0 &&
    side.experiments.length === 0 &&
    side.runs.length === 0
  );
}

const PLAN_ID = /^plan-[a-z0-9-]+-[a-z0-9]{6}$/;
const PLAN_IDEA = /^(idea-[a-z0-9-]+-[a-z2-7]{6})@([1-9][0-9]*)$/;
const PLAN_STATUSES = ['draft', 'approved', 'implemented', 'abandoned'];
/** Files read at once, so a project with thousands of run records does not open them all together. */
const READ_BATCH = 24;

async function mapInBatches<T, R>(
  items: readonly T[],
  work: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += READ_BATCH) {
    out.push(...(await Promise.all(items.slice(i, i + READ_BATCH).map(work))));
  }
  return out;
}

/** The names in `dir` that end with `suffix`, sorted. A folder that is not there has none. */
async function listFiles(fs: FileSystem, dir: string, suffix: string): Promise<string[]> {
  try {
    return (await fs.readDir(dir))
      .filter((e) => e.type !== 'directory' && e.name.endsWith(suffix))
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
}

async function readOptional(fs: FileSystem, file: string): Promise<string | undefined> {
  try {
    return await fs.readText(file);
  } catch {
    return undefined;
  }
}

/** A YAML timestamp as the text a person wrote; a library may hand back a `Date`. */
function stamp(value: unknown): string | undefined {
  if (value === null || value === undefined) return undefined;
  if (value instanceof Date) return instantToString(value.getTime());
  const text = scalarText(value);
  return text === 'null' ? undefined : text;
}

/**
 * The plan in `text` (`.acadus/plans/<id>.md`), or `undefined` when it is not one the plugin would list:
 * front matter that is valid YAML with a valid id, idea (`<idea id>@<version>`) and status, and a smoke
 * configuration (a `yaml smoke` block with a producer). Kotlin: `Plan.parse`.
 */
export function parseTrajectoryPlan(text: string): TrajectoryPlan | undefined {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!match) return undefined;
  let front: unknown;
  try {
    front = parseYaml(match[1] ?? '', { uniqueKeys: false });
  } catch {
    return undefined;
  }
  if (!isObject(front)) return undefined;
  const body = match[2] ?? '';
  const id = (contentOrNull(front['id']) ?? '').trim();
  if (!PLAN_ID.test(id)) return undefined;
  const idea = PLAN_IDEA.exec((contentOrNull(front['idea']) ?? '').trim());
  if (!idea) return undefined;
  const status = (contentOrNull(front['status']) ?? '').trim();
  if (!PLAN_STATUSES.includes(status)) return undefined;
  const smoke = /```yaml smoke\r?\n([\s\S]*?)```/.exec(body)?.[1];
  if (smoke === undefined) return undefined;
  let smokeDoc: unknown;
  try {
    smokeDoc = parseYaml(smoke, { uniqueKeys: false });
  } catch {
    return undefined;
  }
  if (!isObject(smokeDoc) || (contentOrNull(smokeDoc['producer']) ?? '').trim() === '')
    return undefined;
  const kb = (contentOrNull(front['kb']) ?? '').trim();
  const approvedBy = contentOrNull(front['approved_by']);
  return {
    id,
    idea: { idea: idea[1] ?? '', version: Number(idea[2]), kb: kb === '' ? null : kb },
    status,
    createdAt: stamp(front['created_at']) ?? '',
    approvedBy: approvedBy === undefined || approvedBy === 'null' ? null : approvedBy,
    title: /^# (.+)$/m.exec(body)?.[1]?.trim() ?? id,
  };
}

/** The implementation record in `text`, or `undefined` when a required field is missing or of the wrong kind. Kotlin: `ImplementationRecord.read`. */
export function parseImplementationRecord(text: string): ImplementationRecord | undefined {
  const o = parseJsonObject(text);
  if (!o) return undefined;
  const str = (key: string): string | undefined =>
    typeof o[key] === 'string' ? o[key] : undefined;
  const nullableStr = (key: string): string | null | undefined =>
    o[key] === null ? null : typeof o[key] === 'string' ? o[key] : undefined;
  const id = str('id');
  const plan = str('plan');
  const branch = str('branch');
  const baseCommit = str('base_commit');
  const state = str('state');
  const createdAt = str('created_at');
  const headCommit = nullableStr('head_commit');
  const endedAt = nullableStr('ended_at');
  const idea = asObject(o['idea']);
  const agent = asObject(o['agent']);
  if (
    id === undefined ||
    plan === undefined ||
    branch === undefined ||
    baseCommit === undefined ||
    state === undefined ||
    createdAt === undefined ||
    headCommit === undefined ||
    endedAt === undefined ||
    !idea ||
    !agent
  ) {
    return undefined;
  }
  const ideaId = typeof idea['idea'] === 'string' ? idea['idea'] : undefined;
  const version = intOrNull(idea['version']);
  const jobId = typeof agent['job_id'] === 'string' ? agent['job_id'] : undefined;
  const engine = typeof agent['engine'] === 'string' ? agent['engine'] : undefined;
  if (
    ideaId === undefined ||
    version === undefined ||
    jobId === undefined ||
    engine === undefined
  ) {
    return undefined;
  }
  if (!Array.isArray(o['producers']) || !Array.isArray(o['checks'])) return undefined;
  const checks: ImplementationRecord['checks'] = [];
  for (const c of o['checks'] as unknown[]) {
    const check = asObject(c);
    if (!check || typeof check['check'] !== 'string' || typeof check['status'] !== 'string')
      return undefined;
    checks.push({
      check: check['check'],
      status: check['status'] as 'passed' | 'failed' | 'skipped',
      message: typeof check['message'] === 'string' ? check['message'] : null,
    });
  }
  const kb = typeof idea['kb'] === 'string' ? idea['kb'] : null;
  return {
    format: str('format') ?? 'acadus-implementation/1',
    id,
    plan,
    idea: { idea: ideaId, version, kb },
    agent: {
      job_id: jobId,
      engine,
      model: typeof agent['model'] === 'string' ? agent['model'] : null,
    },
    branch,
    base_commit: baseCommit,
    head_commit: headCommit,
    producers: (o['producers'] as unknown[]).filter((p): p is string => typeof p === 'string'),
    checks,
    suggestions: Array.isArray(o['suggestions'])
      ? (o['suggestions'] as unknown[]).filter((p): p is string => typeof p === 'string')
      : [],
    state: state as ImplementationRecord['state'],
    created_at: createdAt,
    ended_at: endedAt,
  };
}

/** `tests:` is one `{idea, version, kb?}` mapping or a list of them. */
function testsOf(raw: unknown): ExpTest[] {
  const items: unknown[] = isObject(raw) ? [raw] : Array.isArray(raw) ? raw : [];
  const out: ExpTest[] = [];
  for (const item of items) {
    if (!isObject(item)) continue;
    const idea = scalarText(item['idea']);
    if (idea === undefined) continue;
    const version =
      typeof item['version'] === 'number'
        ? Math.trunc(item['version'])
        : intOrNull(scalarText(item['version']));
    if (version === undefined) continue;
    out.push({ idea, version, kb: scalarText(item['kb']) ?? null });
  }
  return out;
}

/** The text of a run record's `timestamp`, or its `started_at`, as acadus-exp wrote it. */
function runInstantText(o: JsonObject): string | undefined {
  const timestamp =
    typeof o['timestamp'] === 'string' && o['timestamp'] !== '' ? o['timestamp'] : undefined;
  if (timestamp !== undefined) return timestamp;
  return typeof o['started_at'] === 'string' && o['started_at'] !== ''
    ? o['started_at']
    : undefined;
}

/** The UTC time inside a run id, with or without milliseconds. Kotlin: `RunRecords.timeFromRunId`. */
export function timeFromRunId(runId: string): string | undefined {
  const withMs = /-(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)-(\d{3})(?:-\d+)?$/.exec(runId);
  if (withMs) return `${withMs[1]}T${withMs[2]}:${withMs[3]}:${withMs[4]}.${withMs[5]}Z`;
  const seconds = /-(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)(?:-\d+)?$/.exec(runId);
  if (seconds) return `${seconds[1]}T${seconds[2]}:${seconds[3]}:${seconds[4]}.000Z`;
  return undefined;
}

interface RunRecordFacts {
  fileId: string;
  runId: string;
  producerId: string;
  state: string;
  exitCode: number | null;
  at: string | undefined;
  experimentId: string | null;
  tests: ProducerTest[];
  commit: string | null;
  params: string | null;
  seed: number | null;
}

/** The facts of a run record, read the way `RunRecords.parse` reads version 1 and 2; `undefined` for a file that is not one. */
function readRunRecord(text: string, fileId: string): RunRecordFacts | undefined {
  const raw = parseJsonObject(text);
  if (!raw) return undefined;
  // A JSON null reads like an absent key.
  const o: JsonObject = Object.fromEntries(Object.entries(raw).filter(([, v]) => v !== null));
  const version = o['schema_version'] === undefined ? 1 : o['schema_version'];
  if (version !== 1 && version !== 2) return undefined;
  if (typeof o['producer_id'] !== 'string') return undefined;
  const runId = typeof o['run_id'] === 'string' && o['run_id'] !== '' ? o['run_id'] : fileId;
  if (runId === '') return undefined;
  let state: string;
  let at = runInstantText(o);
  let exitCode: number | null;
  if (version === 2) {
    for (const required of ['runner', 'state', 'state_history'])
      if (!(required in raw)) return undefined;
    if (!('timestamp' in raw)) return undefined;
    if (typeof o['state'] !== 'string') return undefined;
    state = o['state'];
    exitCode = intOrNull(o['exit_code']) ?? null;
  } else {
    const exit = intOrNull(o['exit_code']) ?? 0;
    exitCode = exit;
    state = deriveRunState(exit, o['timed_out'] === true, o['cancelled'] === true);
    at =
      (typeof o['timestamp'] === 'string' && o['timestamp'] !== '' ? o['timestamp'] : undefined) ??
      timeFromRunId(runId);
  }
  const tests: ProducerTest[] = [];
  for (const t of Array.isArray(o['tests']) ? (o['tests'] as unknown[]) : []) {
    const test = asObject(t);
    const idea = typeof test?.['idea'] === 'string' ? test['idea'] : undefined;
    const v = intOrNull(test?.['version']);
    if (idea === undefined || v === undefined) continue;
    tests.push({ idea, version: v, kb: typeof test?.['kb'] === 'string' ? test['kb'] : null });
  }
  const params = asObject(o['params']);
  return {
    fileId,
    runId,
    producerId: o['producer_id'],
    state,
    exitCode,
    at,
    experimentId: typeof o['experiment_id'] === 'string' ? o['experiment_id'] : null,
    tests,
    commit: typeof o['produced_at_commit'] === 'string' ? o['produced_at_commit'] : null,
    params: params
      ? Object.entries(params)
          .map(([k, v]) => `${k}=${contentOrNull(v) ?? JSON.stringify(v)}`)
          .join(',')
      : null,
    seed: intOrNull(o['seed']) ?? null,
  };
}

/**
 * Reads plans, implementation records, experiments, and run records from the project's files with plain
 * file access (no acadus-exp, no editor index), and keeps what names the idea. A file that cannot be read is
 * skipped. A cheap `includes(ideaId)` test comes before any parsing, so a large `.acadus/runs/` stays fast.
 * Kotlin: `ProjectSideReader.read`.
 */
export async function readProjectSide(
  fs: FileSystem,
  base: string,
  ideaId: string,
): Promise<ProjectSide> {
  const acadus = path.join(base, '.acadus');
  const [plans, implementations, runRecords] = await Promise.all([
    readPlans(fs, acadus, ideaId),
    readImplementations(fs, acadus, ideaId),
    readRunRecords(fs, acadus),
  ]);
  const runsByExperiment = new Map<string, { state: string; at: string | undefined }[]>();
  for (const r of runRecords) {
    if (r.record.experimentId === null || r.record.producerId.endsWith('-aggregate')) continue;
    const list = runsByExperiment.get(r.record.experimentId) ?? [];
    list.push({ state: r.record.state, at: r.record.at });
    runsByExperiment.set(r.record.experimentId, list);
  }
  const experiments = await readExperiments(fs, acadus, ideaId, runsByExperiment);
  const runs: RunFact[] = [];
  for (const { text, record } of runRecords) {
    if (!text.includes(ideaId)) continue;
    if (!record.tests.some((t) => t.idea === ideaId)) continue;
    runs.push({
      runId: record.runId,
      producerId: record.producerId,
      at: parseInstant(record.at),
      atText: record.at ?? '',
      state: record.state,
      exitCode: record.exitCode,
      experimentId: record.experimentId,
      tests: record.tests,
      commit: record.commit,
      params: record.params,
      seed: record.seed,
    });
  }
  return { plans, implementations, experiments, runs };
}

async function readPlans(
  fs: FileSystem,
  acadus: string,
  ideaId: string,
): Promise<TrajectoryPlan[]> {
  const dir = path.join(acadus, 'plans');
  const names = await listFiles(fs, dir, '.md');
  const parsed = await mapInBatches(names, async (name) => {
    const text = await readOptional(fs, path.join(dir, name));
    return text === undefined ? undefined : parseTrajectoryPlan(text);
  });
  return parsed.filter((p): p is TrajectoryPlan => p !== undefined && p.idea.idea === ideaId);
}

async function readImplementations(
  fs: FileSystem,
  acadus: string,
  ideaId: string,
): Promise<ImplementationRecord[]> {
  const dir = path.join(acadus, 'implementations');
  const names = await listFiles(fs, dir, '.json');
  const parsed = await mapInBatches(names, async (name) => {
    const text = await readOptional(fs, path.join(dir, name));
    return text === undefined ? undefined : parseImplementationRecord(text);
  });
  return parsed
    .filter((r): r is ImplementationRecord => r !== undefined && r.idea.idea === ideaId)
    .sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0));
}

async function readRunRecords(
  fs: FileSystem,
  acadus: string,
): Promise<{ text: string; record: RunRecordFacts }[]> {
  const dir = path.join(acadus, 'runs');
  const names = await listFiles(fs, dir, '.json');
  const parsed = await mapInBatches(names, async (name) => {
    const text = await readOptional(fs, path.join(dir, name));
    if (text === undefined) return undefined;
    const record = readRunRecord(text, name.slice(0, -'.json'.length));
    return record === undefined ? undefined : { text, record };
  });
  return parsed.filter((p): p is { text: string; record: RunRecordFacts } => p !== undefined);
}

async function readExperiments(
  fs: FileSystem,
  acadus: string,
  ideaId: string,
  runsByExperiment: ReadonlyMap<string, readonly { state: string; at: string | undefined }[]>,
): Promise<ExperimentFact[]> {
  const dir = path.join(acadus, 'experiments');
  const names = await listFiles(fs, dir, '.yaml');
  const facts = await mapInBatches(names, async (name): Promise<ExperimentFact | undefined> => {
    const file = path.join(dir, name);
    const text = await readOptional(fs, file);
    if (text === undefined || !text.includes(ideaId)) return undefined;
    let doc: unknown;
    try {
      doc = parseYaml(text, { uniqueKeys: false });
    } catch {
      return undefined;
    }
    if (!isObject(doc)) return undefined;
    const tests = testsOf(doc['tests']);
    if (!tests.some((t) => t.idea === ideaId)) return undefined;
    const id = name.slice(0, -'.yaml'.length);
    const stateText = await readOptional(fs, path.join(dir, `${id}.state.json`));
    const state = stateText === undefined ? undefined : parseJsonObject(stateText);
    const started = asObject(state?.['invocation'])?.['started_at'];
    const startedText = typeof started === 'string' ? started : undefined;
    const planned = Array.isArray(state?.['items']) ? (state?.['items'] as unknown[]).length : null;
    const runs = runsByExperiment.get(id) ?? [];
    const runTimes = runs.map((r) => parseInstant(r.at)).filter((t): t is number => t !== null);
    const firstRun = runTimes.length > 0 ? Math.min(...runTimes) : null;
    const startedAt = parseInstant(startedText);
    let at = startedAt ?? firstRun;
    if (at === null) {
      const stat = await fs.stat(file);
      at = stat?.mtimeMs ?? null;
    }
    return {
      id,
      path: `.acadus/experiments/${name}`,
      tests,
      at,
      atText:
        startedAt !== null && startedText !== undefined
          ? startedText
          : at === null
            ? ''
            : instantToString(at),
      producer: scalarText(doc['producer']) ?? null,
      planned,
      finished: runs.filter((r) => r.state === 'finished').length,
      runs: runs.length,
    };
  });
  return facts.filter((f): f is ExperimentFact => f !== undefined);
}
