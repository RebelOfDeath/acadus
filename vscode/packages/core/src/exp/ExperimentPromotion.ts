import path from 'node:path';
import { type Operation, NO_OPERATION } from '../contracts/progress';
import {
  ManifestWriteServiceKey,
  ProvenanceGraphServiceKey,
  PropagationServiceKey,
} from '../contracts/services';
import type { AcadusWorkspace } from '../contracts/workspace';
import { serviceKey } from '../contracts/workspace';
import {
  ExperimentPaths,
  experimentOriginOf,
  experimentSupersessionOf,
  javaDoubleToString,
  latestSupersedingRun,
} from '../manifest';
import type { ArtifactDecl } from '../model/provenance';
import type { ConfigurationSummary } from '../model/experiments';
import {
  JsonNumber,
  JsonObjectNode,
  type JsonNode,
  parseLosslessJson,
  quoteJsonString,
} from '../runformat/LosslessJson';
import { UnsupportedFormatError, formatValueStrict } from '../runformat/selectors';
import { kotlinToDoubleOrNull } from '../runformat/javaFormat';
import { ExperimentServiceKey } from './ExperimentService';
import { parseConfigurationSummary } from './ExperimentModels';
import { getArray, isObject } from './jsonAccess';

/** Why a promotion or an update did not happen; the message is for the person. Kotlin: `ExperimentPromotionException`. */
export class ExperimentPromotionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExperimentPromotionError';
  }
}

/** What was asked: a configuration's statistic from the aggregate (`runId` absent), or one run's value (`runId` set). Kotlin: `PromotionRequest`. */
export interface PromotionRequest {
  readonly experimentId: string;
  readonly metric: string;
  readonly configId?: string | null;
  /** `mean`, `std`, `min`, `max` or `n`. Default `mean`. */
  readonly stat?: string;
  readonly runId?: string | null;
  /** A `format` for the value (`%.3f`); `null` uses {@link DEFAULT_PROMOTION_FORMAT} for a statistic and none for a count. */
  readonly format?: string | null;
}

export const DEFAULT_PROMOTION_FORMAT = '%.3f';

export interface PromotionResult {
  readonly artifactId: string;
  readonly producerId: string;
  /** `\acadusvalue{id}`, to paste when nothing was inserted. */
  readonly snippet: string;
  /** True when the macro was inserted into the open `.tex` file. */
  readonly inserted: boolean;
  readonly problems: readonly string[];
}

/**
 * The open `.tex` editor the macro goes into, supplied by the editor layer (IDX-15). Core never sees an editor: it only asks
 * for the text to be inserted at the caret.
 */
export interface PromotionEditor {
  /** Insert `text` at the caret, move the caret behind it and save the document. `false` when it could not. */
  insertAtCaret(text: string): Promise<boolean>;
}

/**
 * Promotes a number from an experiment into the manuscript: an aggregate's statistic of one configuration, or one run's
 * value. The binding is a value artifact on a manifest producer, `<experiment>_summary`, whose `run:` is
 * `acadus-exp experiment aggregate ID`:
 *
 * - an aggregate statistic reads `.acadus/experiments/<id>/aggregate.json` with the selector
 *   `$.by_id.<configuration id>.<metric>.<stat>` (the binding acadus-exp documents),
 * - a run's value reads `.acadus/experiments/<id>/runs/<run id>.json`, a small file this service writes from the experiment's
 *   state (the run, its configuration, seed, commit, and values) so that the value stays the one of that run, with the
 *   selector `$.values.<metric>`.
 *
 * Regenerating the producer runs `experiment aggregate`, which refreshes the aggregate values. {@link updateToLatest} is the
 * fix for a binding that the superseded rule reports. Kotlin: `engine/ExperimentPromotion.kt` (IDX-12, IDX-13, IDX-19).
 */
export interface ExperimentPromotion {
  /**
   * Declares the value, inserts `\acadusvalue{id}` at the caret of `editor` (when it is given), and adopts the outputs, so the
   * value has a fingerprint and the generated values file has it.
   */
  promote(
    request: PromotionRequest,
    editor?: PromotionEditor | null,
    operation?: Operation,
  ): Promise<PromotionResult>;
  /**
   * The fix for a superseded binding. An aggregate value: aggregates the experiment again (`experiment aggregate`, which
   * reads the runs now) and adopts the new file. A pinned run: pins the newest newer run instead and points the artifact at
   * it. Returns what was done.
   */
  updateToLatest(artifactId: string, operation?: Operation): Promise<string>;
}
export const ExperimentPromotionKey = serviceKey<ExperimentPromotion>('acadus.exp.promotion');

interface StateItem {
  index: number;
  configId: string | null;
  configuration: string | null;
  /** The parameters as the state file wrote them (numbers keep their text). */
  params: JsonObjectNode | null;
  seed: number | null;
  runId: string | null;
  values: Map<string, number>;
}

function nodeString(node: JsonNode | undefined): string | null {
  if (typeof node === 'string') return node;
  if (node instanceof JsonNumber) return node.literal;
  if (typeof node === 'boolean') return String(node);
  return null;
}

function nodeInteger(node: JsonNode | undefined): number | null {
  const text = nodeString(node);
  return text !== null && /^[+-]?[0-9]+$/.test(text) ? Number(text) : null;
}

function nodeDouble(node: JsonNode | undefined): number | null {
  if (node instanceof JsonNumber) return Number(node.literal);
  if (typeof node === 'string') return kotlinToDoubleOrNull(node);
  return null;
}

/** The items of `<id>.state.json`, read with the numbers' text kept, or none when the file is missing or unreadable. */
async function readStateItems(
  workspace: AcadusWorkspace,
  experimentId: string,
): Promise<StateItem[]> {
  let root: JsonNode;
  try {
    const text = await workspace.platform.fs.readText(
      workspace.resolve(ExperimentPaths.stateFile(experimentId)),
    );
    root = parseLosslessJson(text);
  } catch {
    return [];
  }
  if (!(root instanceof JsonObjectNode)) return [];
  const items = root.entries.get('items');
  if (!Array.isArray(items)) return [];
  return items.flatMap((item): StateItem[] => {
    if (!(item instanceof JsonObjectNode)) return [];
    const values = new Map<string, number>();
    const rawValues = item.entries.get('values');
    if (rawValues instanceof JsonObjectNode) {
      for (const [key, value] of rawValues.entries) {
        const number = nodeDouble(value);
        if (number !== null) values.set(key, number);
      }
    }
    const params = item.entries.get('params');
    return [
      {
        index: nodeInteger(item.entries.get('index')) ?? 0,
        configId: nodeString(item.entries.get('config_id')),
        configuration: nodeString(item.entries.get('configuration')),
        params: params instanceof JsonObjectNode ? params : null,
        seed: nodeInteger(item.entries.get('seed')),
        runId: nodeString(item.entries.get('run_id')),
        values,
      },
    ];
  });
}

/** The pretty JSON of kotlinx (`prettyPrint = true`): four-space indent, `"key": value`, numbers as they are in the nodes. */
function prettyNode(node: JsonNode, depth = 0): string {
  if (node === null) return 'null';
  if (typeof node === 'boolean') return node ? 'true' : 'false';
  if (typeof node === 'string') return quoteJsonString(node);
  if (node instanceof JsonNumber) return node.literal;
  const pad = ' '.repeat(4 * (depth + 1));
  const close = ' '.repeat(4 * depth);
  if (Array.isArray(node)) {
    if (node.length === 0) return '[]';
    return `[\n${node.map((item) => pad + prettyNode(item, depth + 1)).join(',\n')}\n${close}]`;
  }
  if (node.entries.size === 0) return '{}';
  const lines = [...node.entries].map(
    ([key, value]) => `${pad}${quoteJsonString(key)}: ${prettyNode(value, depth + 1)}`,
  );
  return `{\n${lines.join(',\n')}\n${close}}`;
}

function objectOf(entries: [string, JsonNode][]): JsonObjectNode {
  const node = new JsonObjectNode();
  for (const [key, value] of entries) node.entries.set(key, value);
  return node;
}

export class ExperimentPromotionImpl implements ExperimentPromotion {
  constructor(private readonly workspace: AcadusWorkspace) {}

  private get fs() {
    return this.workspace.platform.fs;
  }

  async promote(
    request: PromotionRequest,
    editor?: PromotionEditor | null,
    operation: Operation = NO_OPERATION,
  ): Promise<PromotionResult> {
    const decl = await this.prepare(request);
    const producerId = ExperimentPaths.summaryProducerId(request.experimentId);
    const outcome = await this.workspace.get(ManifestWriteServiceKey).declareExperimentValue({
      producerId,
      runBlock: {
        kind: 'command',
        argv: ['acadus-exp', 'experiment', 'aggregate', request.experimentId],
      },
      inputs: [ExperimentPaths.experimentFile(request.experimentId)],
      artifact: decl,
    });
    await this.rebuild();
    const snippet = `\\acadusvalue{${outcome.artifactId}}`;
    const inserted =
      editor !== undefined && editor !== null && (await editor.insertAtCaret(snippet));
    await this.rebuild();
    await this.workspace.get(PropagationServiceKey).propagateOnly(outcome.producerId, operation);
    return {
      artifactId: outcome.artifactId,
      producerId: outcome.producerId,
      snippet,
      inserted,
      problems: outcome.problems,
    };
  }

  /** Rebuilds the graph so it sees what was written (the manifest, the pinned run, the macro). */
  private async rebuild(): Promise<void> {
    await this.workspace.get(ProvenanceGraphServiceKey).rebuild();
  }

  /** Checks the request against the files and returns the artifact to declare; writes the pinned-run file for a run. */
  private async prepare(request: PromotionRequest): Promise<ArtifactDecl> {
    const id = request.experimentId;
    const stat = request.stat ?? 'mean';
    if (request.runId === undefined || request.runId === null) {
      const configId = request.configId;
      if (configId === undefined || configId === null) {
        throw new ExperimentPromotionError('Choose a configuration.');
      }
      const configurations = await this.readAggregate(id);
      if (configurations === null) {
        throw new ExperimentPromotionError(
          `Experiment '${id}' has no aggregate yet. Aggregate it first (it writes ${ExperimentPaths.aggregateFile(id)}).`,
        );
      }
      const config = configurations.find((c) => c.id === configId);
      if (config === undefined) {
        throw new ExperimentPromotionError(
          `The aggregate has no configuration '${configId}'. Aggregate again.`,
        );
      }
      const stats = config.metrics[request.metric];
      if (stats === undefined) {
        throw new ExperimentPromotionError(
          `The aggregate has no metric '${request.metric}' for ${config.key}.`,
        );
      }
      let value: number | null;
      switch (stat) {
        case 'mean':
          value = stats.mean;
          break;
        case 'std':
          value = stats.std;
          break;
        case 'min':
          value = stats.min;
          break;
        case 'max':
          value = stats.max;
          break;
        case 'n':
          value = stats.n;
          break;
        default:
          throw new ExperimentPromotionError(
            `Unknown statistic '${stat}'. Use mean, std, min, max, or n.`,
          );
      }
      if (value === null) {
        throw new ExperimentPromotionError(
          stat === 'std'
            ? `The standard deviation of ${config.key} is not defined: ${request.metric} has ${stats.n} value${stats.n === 1 ? '' : 's'}.`
            : `${config.key} has no number for ${request.metric}: no finished run produced one.`,
        );
      }
      const format = this.formatFor(request, value);
      return {
        id: ExperimentPaths.artifactId(id, configId, request.metric, stat),
        kind: 'value',
        path: ExperimentPaths.aggregateFile(id),
        selector: `$.by_id.${configId}.${request.metric}.${stat}`,
        format,
      };
    }
    const runId = request.runId;
    const item = (await readStateItems(this.workspace, id)).find((i) => i.runId === runId);
    if (item === undefined) {
      throw new ExperimentPromotionError(
        `Run '${runId}' is not a run that counts in experiment '${id}' now (see its state), so its value is not available.`,
      );
    }
    const value = item.values.get(request.metric);
    if (value === undefined) {
      throw new ExperimentPromotionError(`Run '${runId}' has no number for '${request.metric}'.`);
    }
    const format = this.formatFor(request, value);
    await this.writePinnedRun(id, item, runId);
    return {
      id: ExperimentPaths.artifactId(
        id,
        item.configId ?? `run${item.index}`,
        request.metric,
        item.seed !== null ? `seed${item.seed}` : 'run',
      ),
      kind: 'value',
      path: ExperimentPaths.pinnedRunFile(id, runId),
      selector: `$.values.${request.metric}`,
      format,
    };
  }

  /** The configurations of `aggregate.json` with their metrics, or `null` when the file is missing or unreadable. */
  private async readAggregate(experimentId: string): Promise<ConfigurationSummary[] | null> {
    let json: unknown;
    try {
      json = JSON.parse(
        await this.fs.readText(this.workspace.resolve(ExperimentPaths.aggregateFile(experimentId))),
      );
    } catch {
      return null;
    }
    if (!isObject(json)) return null;
    return (getArray(json, 'configurations') ?? []).flatMap((entry, position) =>
      isObject(entry) ? [parseConfigurationSummary(entry, position)] : [],
    );
  }

  /** The format of the artifact: the request's, else `%.3f` (none for a count), checked with the strict formatter before anything is written. */
  private formatFor(request: PromotionRequest, value: number): string | null {
    const given = request.format;
    const format =
      given !== undefined && given !== null && given.trim() !== ''
        ? given
        : (request.stat ?? 'mean') === 'n'
          ? null
          : DEFAULT_PROMOTION_FORMAT;
    if (format !== null) {
      try {
        formatValueStrict(javaDoubleToString(value), format);
      } catch (error) {
        if (error instanceof UnsupportedFormatError) {
          throw new ExperimentPromotionError(error.message || 'Unsupported format');
        }
        throw error;
      }
    }
    return format;
  }

  /** `.acadus/experiments/<id>/runs/<run id>.json`: pretty JSON, a trailing newline, the keys of `acadus-promoted-run/1`. */
  private async writePinnedRun(
    experimentId: string,
    item: StateItem,
    runId: string,
  ): Promise<void> {
    const finished = await experimentSupersessionOf(this.workspace).finishedRuns(experimentId);
    const record = finished.find((r) => r.run_id === runId);
    const entries: [string, JsonNode][] = [
      ['format', ExperimentPaths.PINNED_FORMAT],
      ['experiment_id', experimentId],
      ['run_id', runId],
      ['configuration', item.configuration ?? ''],
      ['config_id', item.configId ?? ''],
    ];
    if (item.seed !== null) entries.push(['seed', new JsonNumber(String(item.seed))]);
    if (item.params !== null) entries.push(['params', item.params]);
    if (record?.produced_at_commit !== undefined && record.produced_at_commit !== null) {
      entries.push(['commit', record.produced_at_commit]);
    }
    const endedAt = record?.ended_at ?? record?.timestamp;
    if (endedAt !== undefined && endedAt !== null) entries.push(['ended_at', endedAt]);
    entries.push([
      'values',
      objectOf(
        [...item.values].map(([k, v]): [string, JsonNode] => [
          k,
          new JsonNumber(javaDoubleToString(v)),
        ]),
      ),
    ]);
    const file = this.workspace.resolve(ExperimentPaths.pinnedRunFile(experimentId, runId));
    await this.fs.mkdir(path.dirname(file));
    await this.fs.writeFile(file, `${prettyNode(objectOf(entries))}\n`);
  }

  async updateToLatest(artifactId: string, operation: Operation = NO_OPERATION): Promise<string> {
    const graph = this.workspace.get(ProvenanceGraphServiceKey);
    const decl = graph.artifactDecl(artifactId);
    if (decl === undefined) throw new ExperimentPromotionError(`Unknown artifact '${artifactId}'.`);
    const producer = graph.producerForArtifact(artifactId);
    if (producer === undefined) {
      throw new ExperimentPromotionError(`No producer declares '${artifactId}'.`);
    }
    const origin = await experimentOriginOf(this.fs, this.workspace.root, decl);
    if (origin === null) {
      throw new ExperimentPromotionError(`'${artifactId}' does not read an experiment result.`);
    }
    const superseded = await experimentSupersessionOf(this.workspace).check(origin);
    if (superseded === null) return `'${artifactId}' already holds the latest result.`;
    if (origin.kind === 'aggregate') {
      const answer = await this.workspace.get(ExperimentServiceKey).aggregate(origin.experimentId);
      if (!answer.ok) {
        throw new ExperimentPromotionError(
          `Aggregating '${origin.experimentId}' failed: ${answer.error}`,
        );
      }
      await this.rebuild();
    } else {
      const newest = latestSupersedingRun(superseded);
      const item = (await readStateItems(this.workspace, origin.experimentId)).find(
        (i) => i.runId === newest.run_id,
      );
      if (item === undefined) {
        throw new ExperimentPromotionError(
          `The newest run ${newest.run_id} is not in the experiment's state, so its value is not available. Run the experiment again.`,
        );
      }
      if (!item.values.has(origin.metric)) {
        throw new ExperimentPromotionError(
          `Run ${newest.run_id} has no number for '${origin.metric}'.`,
        );
      }
      await this.writePinnedRun(origin.experimentId, item, newest.run_id);
      const repointed = await this.workspace
        .get(ManifestWriteServiceKey)
        .repointArtifact(
          artifactId,
          ExperimentPaths.pinnedRunFile(origin.experimentId, newest.run_id),
        );
      if (!repointed) {
        throw new ExperimentPromotionError(
          `The manifest does not declare '${artifactId}' any more.`,
        );
      }
      await this.rebuild();
    }
    await this.workspace.get(PropagationServiceKey).propagateOnly(producer.id, operation);
    if (origin.kind === 'aggregate') {
      const n = superseded.newerRuns.length;
      return `Aggregated '${origin.experimentId}' again; '${artifactId}' now reads ${n} more run${n === 1 ? '' : 's'}.`;
    }
    return `'${artifactId}' now reads run ${latestSupersedingRun(superseded).run_id}.`;
  }
}
