import path from 'node:path';
import type { FileSystem } from '../contracts/fs';
import type { ProcessRunner } from '../contracts/process';
import type { JsonObject } from '../model/json';
import type { ArtifactDecl } from '../model/provenance';
import { kotlinTrim } from './kotlinText';
import { isFinishedSummary, readRunRecord, type RunRecordSummary } from './runRecordReader';

/**
 * Where acadus-exp keeps an experiment's files, relative to the project (`docs/experiments.md` of acadus-exp),
 * and the plugin's pinned runs. Kotlin: `ExperimentPaths` in `engine/ExperimentValues.kt`.
 */
export const ExperimentPaths = {
  experimentFile: (id: string) => `.acadus/experiments/${id}.yaml`,
  stateFile: (id: string) => `.acadus/experiments/${id}.state.json`,
  aggregateFile: (id: string) => `.acadus/experiments/${id}/aggregate.json`,
  /** The file of a pinned run: the plugin writes it when a single run's value is promoted. */
  pinnedRunFile: (id: string, runId: string) => `.acadus/experiments/${id}/runs/${runId}.json`,
  /** The manifest producer that owns the values promoted from experiment `id`; producer ids allow letters, digits and `_`. */
  summaryProducerId: (id: string) => `${id.replace(/[^A-Za-z0-9_]/g, '_')}_summary`,
  /** An artifact id (letters, digits, `_`, as `\acadusvalue` accepts) built from `parts`. */
  artifactId: (...parts: string[]) => parts.map((p) => p.replace(/[^A-Za-z0-9_]/g, '_')).join('_'),
  PINNED_FORMAT: 'acadus-promoted-run/1',
} as const;

/** What a value artifact reads: one statistic of one configuration of an aggregate, or one metric of one pinned run. */
export type ExperimentOrigin =
  | { kind: 'aggregate'; experimentId: string; configId: string; metric: string; stat: string }
  | { kind: 'pinned'; experimentId: string; runId: string; metric: string };

const AGGREGATE_PATH = /^\.acadus\/experiments\/([A-Za-z0-9_-]+)\/aggregate\.json$/;
const PINNED_PATH = /^\.acadus\/experiments\/([A-Za-z0-9_-]+)\/runs\/([^/]+)\.json$/;
const BY_ID = /^\.by_id\.([A-Za-z0-9_]+)\.([^.[\]]+)\.(mean|std|min|max|n)$/;
const BY_INDEX = /^\.configurations\[(\d+)\]\.metrics\.([^.[\]]+)\.(mean|std|min|max|n)$/;
const PINNED_SELECTOR = /^\.values\.([^.[\]]+)$/;

/** One configuration of an aggregate, as far as the superseded rule reads it. Kotlin: `ConfigurationSummary`. */
export interface AggregateConfiguration {
  index: number;
  id: string;
  key: string;
  params: JsonObject | null;
  runIds: string[];
}

/** `.acadus/experiments/<id>/aggregate.json` (`acadus-aggregate/1`). */
export interface AggregateFile {
  experimentId: string;
  producer: string | null;
  commit: string | null;
  configurations: AggregateConfiguration[];
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringOf(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

/** The aggregate of `experimentId`, or `null` when the file is missing or unreadable. */
export async function readAggregateFile(
  fs: Pick<FileSystem, 'readText'>,
  root: string,
  experimentId: string,
): Promise<AggregateFile | null> {
  let json: unknown;
  try {
    json = JSON.parse(
      await fs.readText(path.join(root, ...ExperimentPaths.aggregateFile(experimentId).split('/'))),
    );
  } catch {
    return null;
  }
  if (!isObject(json)) return null;
  const configurations = Array.isArray(json['configurations']) ? json['configurations'] : [];
  return {
    experimentId: stringOf(json['experiment_id']) ?? experimentId,
    producer: stringOf(json['producer']),
    commit: stringOf(json['commit']),
    configurations: configurations.flatMap((entry, position) => {
      if (!isObject(entry)) return [];
      return [
        {
          index: typeof entry['index'] === 'number' ? entry['index'] : position,
          id: stringOf(entry['id']) ?? '',
          key: stringOf(entry['key']) ?? '',
          params: isObject(entry['params']) ? (entry['params'] as JsonObject) : null,
          runIds: Array.isArray(entry['run_ids'])
            ? entry['run_ids'].filter((id): id is string => typeof id === 'string')
            : [],
        },
      ];
    }),
  };
}

/**
 * The origin of `artifact`, or `null` when it does not read an experiment file. An aggregate selector that
 * names a configuration by position is resolved through the file. Kotlin: `ExperimentOrigin.of`.
 */
export async function experimentOriginOf(
  fs: Pick<FileSystem, 'readText'>,
  root: string,
  artifact: Pick<ArtifactDecl, 'path' | 'selector'>,
): Promise<ExperimentOrigin | null> {
  const filePath = artifact.path.replaceAll('\\', '/');
  if (artifact.selector === null || artifact.selector === undefined) return null;
  let selector = kotlinTrim(artifact.selector);
  if (selector.startsWith('json:')) selector = selector.slice('json:'.length);
  if (selector.startsWith('$')) selector = selector.slice(1);

  const aggregate = AGGREGATE_PATH.exec(filePath);
  if (aggregate) {
    const experimentId = aggregate[1] as string;
    const byId = BY_ID.exec(selector);
    if (byId) {
      return {
        kind: 'aggregate',
        experimentId,
        configId: byId[1] as string,
        metric: byId[2] as string,
        stat: byId[3] as string,
      };
    }
    const byIndex = BY_INDEX.exec(selector);
    if (byIndex) {
      const file = await readAggregateFile(fs, root, experimentId);
      const config = file?.configurations[Number(byIndex[1])];
      if (!config) return null;
      return {
        kind: 'aggregate',
        experimentId,
        configId: config.id,
        metric: byIndex[2] as string,
        stat: byIndex[3] as string,
      };
    }
    return null;
  }
  const pinned = PINNED_PATH.exec(filePath);
  if (pinned) {
    const metric = PINNED_SELECTOR.exec(selector)?.[1];
    if (metric === undefined) return null;
    return {
      kind: 'pinned',
      experimentId: pinned[1] as string,
      runId: pinned[2] as string,
      metric,
    };
  }
  return null;
}

/** An item of an experiment's state file: the run that counts for a planned run, with the values the driver read from it. */
export interface StateItem {
  index: number;
  configId: string | null;
  configuration: string | null;
  params: JsonObject | null;
  seed: number | null;
  runId: string | null;
  values: Record<string, number>;
}

/** `.acadus/experiments/<id>.state.json` (`acadus-experiment-state/1`), which holds each run's value artifacts. */
export async function readExperimentState(
  fs: Pick<FileSystem, 'readText'>,
  root: string,
  experimentId: string,
): Promise<StateItem[]> {
  let json: unknown;
  try {
    json = JSON.parse(
      await fs.readText(path.join(root, ...ExperimentPaths.stateFile(experimentId).split('/'))),
    );
  } catch {
    return [];
  }
  if (!isObject(json) || !Array.isArray(json['items'])) return [];
  return json['items'].flatMap((item) => {
    if (!isObject(item)) return [];
    const values: Record<string, number> = {};
    if (isObject(item['values'])) {
      for (const [key, value] of Object.entries(item['values'])) {
        if (typeof value === 'number') values[key] = value;
      }
    }
    const seed =
      typeof item['seed'] === 'number' && Number.isInteger(item['seed']) ? item['seed'] : null;
    return [
      {
        index:
          typeof item['index'] === 'number' && Number.isInteger(item['index']) ? item['index'] : 0,
        configId: stringOf(item['config_id']),
        configuration: stringOf(item['configuration']),
        params: isObject(item['params']) ? (item['params'] as JsonObject) : null,
        seed,
        runId: stringOf(item['run_id']),
        values,
      },
    ];
  });
}

/** A newer finished result than the one a value is bound to; see {@link ExperimentSupersession}. */
export interface Superseded {
  experimentId: string;
  configuration: string;
  /** Finished runs of the configuration that the bound result does not cite, oldest first. */
  newerRuns: RunRecordSummary[];
}

/** The newest of {@link Superseded.newerRuns}. */
export function latestSupersedingRun(superseded: Superseded): RunRecordSummary {
  return superseded.newerRuns[superseded.newerRuns.length - 1] as RunRecordSummary;
}

/** The warning text of the Superseded Result inspection. Kotlin: `Superseded.message()`. */
export function supersededMessage(superseded: Superseded): string {
  const n = superseded.newerRuns.length;
  const latest = latestSupersedingRun(superseded);
  const at = latest.endedAt ?? latest.timestamp;
  return (
    `This value comes from experiment '${superseded.experimentId}', configuration ${superseded.configuration}, ` +
    `but ${n} newer finished run${n === 1 ? '' : 's'} of that configuration exist${n === 1 ? 's' : ''} ` +
    `(the latest ended ${at ?? 'at an unknown time'}).`
  );
}

/** `k=v,k=v`: the parameters of a run, for a message. */
export function formatExperimentParams(params: JsonObject | null): string {
  if (params === null) return '';
  return Object.entries(params)
    .map(([key, value]) => `${key}=${typeof value === 'string' ? value : JSON.stringify(value)}`)
    .join(',');
}

/**
 * Parameter objects are equal when every key has the same value, numbers compared as numbers (`2` and
 * `2.0`). Kotlin: `ExperimentSupersession.sameParams`.
 */
export function sameParams(a: JsonObject | null, b: JsonObject | null): boolean {
  if (a === null || b === null) return a === b;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => {
    if (!(key in b)) return false;
    const v = a[key];
    const w = b[key];
    if (typeof v === 'number' && typeof w === 'number') return v === w;
    return JSON.stringify(v) === JSON.stringify(w);
  });
}

/** Whether commit `descendant` is `ancestor` or has it among its ancestors. */
export type IsAncestor = (ancestor: string, descendant: string) => Promise<boolean>;

/**
 * `git merge-base --is-ancestor`, cached per pair. False for anything else, including an unknown commit, no git
 * and a project that is not a repository. Kotlin: `GitHead.isAncestor`. Workstream C1 owns the git helpers;
 * this one is the single call the superseded rule needs.
 */
export function gitIsAncestor(process: ProcessRunner, root: string): IsAncestor {
  const cache = new Map<string, boolean>();
  return async (ancestor, descendant) => {
    if (ancestor === descendant) return true;
    const key = `${ancestor}:${descendant}`;
    const cached = cache.get(key);
    if (cached !== undefined) return cached;
    const result = await process.run({
      argv: ['git', '--no-optional-locks', 'merge-base', '--is-ancestor', ancestor, descendant],
      cwd: root,
      timeoutMs: 15_000,
    });
    const answer = result.startError === undefined && result.exitCode === 0 && !result.timedOut;
    cache.set(key, answer);
    return answer;
  };
}

interface CachedRuns {
  stamp: string;
  records: RunRecordSummary[];
}

function endOf(record: RunRecordSummary): string | null {
  return record.endedAt ?? record.timestamp;
}

/**
 * Whether the result a bound value comes from has been superseded. The rule, in full:
 *
 * A finished run of the same experiment and configuration (same parameters; for a pinned run also the same
 * seed) is newer than the bound result when
 * 1. it is not one of the runs the bound result cites (the aggregate's `run_ids` of the configuration, or the
 *    pinned run itself),
 * 2. it ended after the latest run the bound result cites (`ended_at`, else the record's `timestamp`;
 *    compared as strings of ISO instants, a missing one counting as empty), and
 * 3. it was made at the commit of the bound result or at a commit that descends from it
 *    (`git merge-base --is-ancestor`); outside git, or when the bound result has no commit, only 1 and 2
 *    apply. A run at a commit that is not a descendant (another branch) is ignored.
 *
 * An aggregate that was written again is not "newer" by this rule: the value then differs from the text, which
 * is what the stale check reports.
 */
export class ExperimentSupersession {
  private readonly cache = new Map<string, CachedRuns>();

  constructor(
    private readonly fs: FileSystem,
    private readonly root: string,
    private readonly isAncestor: IsAncestor,
  ) {}

  /** The finished runs of `experimentId` in `.acadus/runs/` (aggregate records excluded), cached until the folder changes. */
  async finishedRuns(experimentId: string): Promise<RunRecordSummary[]> {
    const dir = path.join(this.root, '.acadus', 'runs');
    let entries;
    try {
      entries = (await this.fs.readDir(dir)).filter((e) => e.name.endsWith('.json'));
    } catch {
      return [];
    }
    let newest = 0;
    for (const entry of entries) {
      const stat = await this.fs.stat(path.join(dir, entry.name));
      if (stat && stat.mtimeMs > newest) newest = stat.mtimeMs;
    }
    const folder = await this.fs.stat(dir);
    const stamp = `${entries.length}:${newest}:${folder?.mtimeMs ?? 0}`;
    const cached = this.cache.get(experimentId);
    if (cached?.stamp === stamp) return cached.records;

    const records: RunRecordSummary[] = [];
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      try {
        const record = readRunRecord(
          await this.fs.readText(path.join(dir, entry.name)),
          entry.name.replace(/\.json$/, ''),
        );
        if (
          record.experimentId === experimentId &&
          isFinishedSummary(record) &&
          !record.isAggregate
        ) {
          records.push(record);
        }
      } catch {
        // A record that cannot be read is not a candidate.
      }
    }
    this.cache.set(experimentId, { stamp, records });
    return records;
  }

  async check(origin: ExperimentOrigin): Promise<Superseded | null> {
    return origin.kind === 'aggregate' ? this.checkAggregate(origin) : this.checkPinned(origin);
  }

  private async checkAggregate(
    origin: Extract<ExperimentOrigin, { kind: 'aggregate' }>,
  ): Promise<Superseded | null> {
    const aggregate = await readAggregateFile(this.fs, this.root, origin.experimentId);
    const config = aggregate?.configurations.find((c) => c.id === origin.configId);
    if (!aggregate || !config) return null;
    const all = await this.finishedRuns(origin.experimentId);
    const cited = new Set(config.runIds);
    const boundEnds = all
      .filter((r) => cited.has(r.runId))
      .map(endOf)
      .filter((end): end is string => end !== null);
    if (boundEnds.length === 0) return null;
    const boundEnd = boundEnds.reduce((a, b) => (a >= b ? a : b));
    const newer: RunRecordSummary[] = [];
    for (const run of all) {
      if (cited.has(run.runId)) continue;
      if (!sameParams(run.params, config.params)) continue;
      if ((endOf(run) ?? '') <= boundEnd) continue;
      if (!(await this.descends(aggregate.commit, run.producedAtCommit))) continue;
      newer.push(run);
    }
    if (newer.length === 0) return null;
    return {
      experimentId: origin.experimentId,
      configuration: config.key.trim().length > 0 ? config.key : config.id,
      newerRuns: newer.sort(byEnd),
    };
  }

  private async checkPinned(
    origin: Extract<ExperimentOrigin, { kind: 'pinned' }>,
  ): Promise<Superseded | null> {
    const all = await this.finishedRuns(origin.experimentId);
    const bound = all.find((r) => r.runId === origin.runId);
    if (!bound) return null;
    const boundEnd = endOf(bound);
    if (boundEnd === null) return null;
    const newer: RunRecordSummary[] = [];
    for (const run of all) {
      if (run.runId === bound.runId) continue;
      if (run.seed !== bound.seed || !sameParams(run.params, bound.params)) continue;
      if ((endOf(run) ?? '') <= boundEnd) continue;
      if (!(await this.descends(bound.producedAtCommit, run.producedAtCommit))) continue;
      newer.push(run);
    }
    if (newer.length === 0) return null;
    return {
      experimentId: origin.experimentId,
      configuration:
        formatExperimentParams(bound.params) + (bound.seed !== null ? `, seed ${bound.seed}` : ''),
      newerRuns: newer.sort(byEnd),
    };
  }

  private async descends(bound: string | null, candidate: string | null): Promise<boolean> {
    if (bound === null) return true;
    if (candidate === null) return false;
    return this.isAncestor(bound, candidate);
  }
}

function byEnd(a: RunRecordSummary, b: RunRecordSummary): number {
  const x = endOf(a) ?? '';
  const y = endOf(b) ?? '';
  return x < y ? -1 : x > y ? 1 : 0;
}
