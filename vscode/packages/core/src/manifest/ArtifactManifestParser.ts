import path from 'node:path';
import type { Clock } from '../contracts/clock';
import type { FileSystem } from '../contracts/fs';
import type { ManifestParseResult, ManifestProblem } from '../model/problems';
import type { Producer } from '../model/provenance';
import { parseManifestYaml } from './ManifestParser';
import type { RunRecord } from '../model/runRecord';
import { isFinishedRecord } from '../model/runRecord';
import { parseRunRecord } from '../records/RunRecords';
import { kotlinIsBlank } from '../runformat/kotlinText';

/** Project-relative path of the manifest. Kotlin: `AcadusProjectDetector.MANIFEST`. */
export const MANIFEST = '.acadus/manifest.yaml';
const RUNS_DIR = '.acadus/runs';
/** A file written this recently may change again with the same time and size, so it is not cached. */
const RACY_WINDOW_MS = 2000;

interface CachedRecord {
  stamp: string;
  summary: RunRecord | null;
  error: string | null;
}

/** The text without a leading byte order mark. */
function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

/**
 * Reads the manifest and the run records of a project and merges them into the producers the graph holds.
 * Kotlin: `engine/ArtifactManifestParser.kt`.
 *
 * Run records are read again on every call, as in Kotlin, except that a record whose file has the same
 * modification time and size as last time (and was written more than two seconds before) is not parsed
 * again. A project with thousands of records would otherwise pay for all of them on every rebuild.
 */
export class ArtifactManifestParser {
  private readonly cache = new Map<string, CachedRecord>();

  constructor(
    private readonly fs: FileSystem,
    private readonly root: string,
    private readonly clock?: Pick<Clock, 'now'>,
  ) {}

  private abs(relative: string): string {
    return path.join(this.root, ...relative.split('/'));
  }

  /** The manifest merged with the run records. */
  async parse(): Promise<ManifestParseResult> {
    const manifest = await this.parseManifestFile();
    const runs = await this.parseRunRecords();
    return mergeManifestAndRuns(manifest, runs);
  }

  /** The manifest alone. A missing file gives no producers and no problems. */
  async parseManifestFile(): Promise<ManifestParseResult> {
    const file = this.abs(MANIFEST);
    let content: string;
    try {
      content = await this.fs.readText(file);
    } catch (error) {
      if (isMissing(error)) return { producers: [], problems: [] };
      return {
        producers: [],
        problems: [{ message: `Failed to read manifest: ${errorMessage(error)}`, path: file }],
      };
    }
    return this.parseYamlContent(stripBom(content), file);
  }

  /** Parse manifest text; a read or YAML error gives one problem and no producers. */
  parseYamlContent(content: string, sourcePath: string): ManifestParseResult {
    try {
      return parseManifestYaml(content, sourcePath);
    } catch (error) {
      return {
        producers: [],
        problems: [
          { message: `Failed to read manifest: ${errorMessage(error)}`, path: sourcePath },
        ],
      };
    }
  }

  /**
   * The producers that finished runs declared. Only finished runs count, and not an aggregate record: for
   * each producer the record with the greatest `timestamp` wins.
   */
  async parseRunRecords(): Promise<ManifestParseResult> {
    const dir = this.abs(RUNS_DIR);
    let entries;
    try {
      entries = await this.fs.readDir(dir);
    } catch (error) {
      if (isMissing(error)) return { producers: [], problems: [] };
      throw error;
    }
    const problems: ManifestProblem[] = [];
    const byProducer = new Map<string, RunRecord>();
    const names = entries
      .filter((e) => e.type !== 'directory' && e.name.endsWith('.json'))
      .map((e) => e.name)
      .sort();
    const seen = new Set<string>();
    for (const name of names) {
      const file = path.join(dir, name);
      seen.add(name);
      const outcome = await this.readRecord(file, name);
      if (outcome === 'blank') continue;
      if (outcome.error !== null) {
        problems.push({ message: `Failed to parse run record: ${outcome.error}`, path: file });
        continue;
      }
      const record = outcome.summary;
      if (record === null) continue;
      // Only a run that finished: a `running` record has no exit code yet. An aggregate record is
      // acadus-exp's account of an `experiment aggregate`; it has no script to run, and its artifact id
      // (`aggregate`) is the same for every experiment.
      if (isFinishedRecord(record) && !('aggregate_of' in record)) {
        const existing = byProducer.get(record.producer_id);
        if (existing === undefined || (record.timestamp ?? '') > (existing.timestamp ?? '')) {
          byProducer.set(record.producer_id, record);
        }
      }
    }
    for (const key of this.cache.keys()) if (!seen.has(path.basename(key))) this.cache.delete(key);

    const producers: Producer[] = [...byProducer.values()].map((record) => ({
      id: record.producer_id,
      script: record.script ?? '',
      interpreter: 'project',
      inputs: record.inputs ?? [],
      artifacts: record.artifacts ?? [],
      args: [],
      env: {},
      tests: [],
    }));
    return { producers, problems };
  }

  private async readRecord(
    file: string,
    name: string,
  ): Promise<'blank' | { summary: RunRecord | null; error: string | null }> {
    try {
      const stat = await this.fs.stat(file);
      const stamp = stat ? `${stat.mtimeMs}:${stat.size}` : '';
      const cached = this.cache.get(file);
      if (cached && stat && cached.stamp === stamp) return cached;
      const content = await this.fs.readText(file);
      // An empty file is a run that has started and not finished: it holds its id until the record replaces it.
      if (kotlinIsBlank(content)) return 'blank';
      let result: { summary: RunRecord | null; error: string | null };
      try {
        result = { summary: parseRunRecord(content, name.replace(/\.json$/, '')), error: null };
      } catch (error) {
        result = { summary: null, error: errorMessage(error) };
      }
      const now = this.clock?.now() ?? Date.now();
      if (stat && now - stat.mtimeMs > RACY_WINDOW_MS) this.cache.set(file, { stamp, ...result });
      return result;
    } catch (error) {
      return { summary: null, error: errorMessage(error) };
    }
  }
}

/**
 * Merge manifest and run records. A producer only seen in run records (declared at runtime through the
 * Python helper) comes from its most recent successful run. For a producer the manifest declares, the
 * manifest stays authoritative, and the run record only adds artifacts and inputs the manifest does not
 * list: replacing it wholesale dropped the manifest's `interpreter`, `args`, `env` and `cwd` after the
 * first run, and hid later changes to the manifest's own declarations.
 */
export function mergeManifestAndRuns(
  manifest: ManifestParseResult,
  runs: ManifestParseResult,
): ManifestParseResult {
  const problems: ManifestProblem[] = [...manifest.problems, ...runs.problems];
  const producerMap = new Map<string, Producer>();
  for (const producer of manifest.producers) {
    if (producerMap.has(producer.id)) {
      problems.push({ message: `Duplicate producer id: '${producer.id}'` });
    }
    // The later one replaces the earlier in the map, keeping the first position.
    producerMap.set(producer.id, producer);
  }

  for (const fromRun of runs.producers) {
    const declared = producerMap.get(fromRun.id);
    if (declared === undefined) {
      producerMap.set(fromRun.id, fromRun);
      continue;
    }
    const declaredIds = new Set(declared.artifacts.map((a) => a.id));
    producerMap.set(fromRun.id, {
      ...declared,
      inputs: [...new Set([...declared.inputs, ...fromRun.inputs])],
      artifacts: [
        ...declared.artifacts,
        ...fromRun.artifacts.filter((a) => !declaredIds.has(a.id)),
      ],
    });
  }

  // Check for duplicate artifact ids across all producers.
  const seenArtifactIds = new Set<string>();
  for (const producer of producerMap.values()) {
    for (const artifact of producer.artifacts) {
      if (seenArtifactIds.has(artifact.id)) {
        problems.push({ message: `Duplicate artifact id: '${artifact.id}'` });
      }
      seenArtifactIds.add(artifact.id);
    }
  }
  return { producers: [...producerMap.values()], problems };
}
