import type { JsonObject, JsonValue } from '../model/json';
import type { ArtifactDecl, ProducerTest } from '../model/provenance';
import type { RunRecord } from '../model/runRecord';
import { isTerminalState } from '../model/runRecord';
import { isNormalizedCommit } from '../git/commit';
import { kotlinIsBlank, kotlinTrim } from '../runformat/kotlinText';
import { prettyJson } from './prettyJson';

/** The export format versions the plugin writes. Kotlin: `ExportVersion`. */
export type ExportVersion = 'acadus-run/1' | 'acadus-run/2';

/** The newest format the plugin writes. */
export const EXPORT_FORMAT: ExportVersion = 'acadus-run/2';

/** The size acadus-kb accepts (its `MAX_EXPORT_BYTES`): 1,000,000 bytes, not 2^20. */
export const MAX_EXPORT_BYTES = 1_000_000;

/** The stable codes of a refused export, as `docs/agents/exp/run-format.md` lists them, plus the ones for a run id that names nothing. */
export const ExportRefusal = {
  INVALID_NAME: 'invalid-name',
  NOT_FINISHED: 'not-finished',
  NO_FINGERPRINT: 'no-fingerprint',
  INPUTS_HASH_TOO_LONG: 'inputs-hash-too-long',
  PATH_INVALID: 'path-invalid',
  PATH_ABSOLUTE: 'path-absolute',
  PATH_ESCAPES: 'path-escapes',
  TOO_MANY_ARTIFACTS: 'too-many-artifacts',
  TOO_MANY_INPUTS: 'too-many-inputs',
  NO_SCRIPT: 'no-script',
  NO_COMMIT_CLEAN_TREE: 'no-commit-clean-tree',
  BAD_COMMIT: 'bad-commit',
  TOO_MANY_TESTS: 'too-many-tests',
  TOO_LARGE: 'too-large',
  /** Not in the format: the run id names no readable record. */
  NO_SUCH_RUN: 'no-such-run',
  UNKNOWN: 'unknown',
} as const;

export type ExportRefusalCode = (typeof ExportRefusal)[keyof typeof ExportRefusal];

/** A run that cannot be exported: the message says why and what to do, `code` is the stable reason. Kotlin: `RunExportException`. */
export class RunExportError extends Error {
  override readonly name = 'RunExportError';
  constructor(
    message: string,
    readonly code: ExportRefusalCode = ExportRefusal.UNKNOWN,
  ) {
    super(message);
  }
}

/** The run export's name rule (a project, producer, artifact, or run id). */
export const EXPORT_NAME = /^[A-Za-z0-9][A-Za-z0-9._:+-]{0,127}$/;

const DRIVE = /^[A-Za-z]:/;

/**
 * The `acadus-run` document as the format names its keys, in the order they are written. Keys the Kotlin class leaves
 * out when they hold no value are absent here too.
 */
export interface RunExportDocument {
  format: ExportVersion;
  project: string;
  producer: { id: string; script: string; inputs: string[]; artifacts: ArtifactDecl[] };
  run: {
    run_id: string;
    exit_code: number;
    timestamp?: string;
    duration_ms?: number;
    env_signature?: { python_version?: string; deps_hash?: string };
    timed_out: boolean;
    cancelled: boolean;
    in_git: boolean;
    repo?: string;
    runner?: string;
    state?: string;
    experiment_id?: string;
    environment_identity?: { kind: string; identity: string };
    target?: JsonObject;
    params?: JsonObject;
    seed?: number;
  };
  fingerprint: {
    producerId: string;
    inputsHash: string;
    outputsHash: Record<string, string>;
    producedAtCommit: string | null;
    producedAtIso?: string;
    producedDirty: boolean;
    fingerprintVersion?: number;
    patchHash?: string;
  };
  tests: ProducerTest[];
}

/** The export as UTF-8 JSON text with a four-space indent and a trailing newline. Kotlin: `RunExportService.encode`. */
export function encodeRunExport(document: RunExportDocument): string {
  return `${prettyJson(document as unknown as JsonValue)}\n`;
}

/** Bytes of `text` in UTF-8. */
export function utf8Length(text: string): number {
  return Buffer.byteLength(text, 'utf8');
}

/** {@link encodeRunExport}, refused with `too-large` when the text is over {@link MAX_EXPORT_BYTES} bytes. */
export function encodeRunExportWithinLimit(document: RunExportDocument): string {
  const text = encodeRunExport(document);
  const bytes = utf8Length(text);
  if (bytes > MAX_EXPORT_BYTES) {
    throw new RunExportError(
      `The export of run '${document.run.run_id}' is ${bytes} bytes, over the ${MAX_EXPORT_BYTES}-byte limit of the format.`,
      ExportRefusal.TOO_LARGE,
    );
  }
  return text;
}

/**
 * The project name for the export: the manifest's `project:` or the project folder's name, with characters outside
 * `A-Za-z0-9._:+-` replaced by `-`, leading characters that are not letters or digits dropped, and at most 128
 * characters. Kotlin: `RunExportService.projectName`.
 */
export function exportProjectName(raw: string): string {
  const cleaned = kotlinTrim(raw)
    .replace(/[^A-Za-z0-9._:+-]/g, '-')
    .replace(/^[._:+-]+/, '')
    .slice(0, 128);
  return cleaned.length === 0 ? 'project' : cleaned;
}

function requireName(what: string, value: string): void {
  if (!EXPORT_NAME.test(value)) {
    throw new RunExportError(
      `The ${what} '${value}' is not allowed in an export (1 to 128 letters, digits, and . _ : + -, starting with a letter or digit).`,
      ExportRefusal.INVALID_NAME,
    );
  }
}

/** `path` with forward slashes, refused when absolute, on a drive, empty, too long, or with a `..` segment. */
function relativePath(what: string, original: string): string {
  const p = original.replace(/\\/g, '/');
  if (kotlinIsBlank(p) || p.length > 500) {
    throw new RunExportError(
      `The ${what} '${original}' is empty or longer than 500 characters.`,
      ExportRefusal.PATH_INVALID,
    );
  }
  if (p.startsWith('/') || DRIVE.test(p)) {
    throw new RunExportError(
      `The ${what} '${original}' is an absolute path. An export holds paths relative to the project root, so a script or output outside the project cannot be exported.`,
      ExportRefusal.PATH_ABSOLUTE,
    );
  }
  if (p.split('/').includes('..')) {
    throw new RunExportError(
      `The ${what} '${original}' leaves the project with '..'.`,
      ExportRefusal.PATH_ESCAPES,
    );
  }
  return p;
}

function isNonEmptyString(value: JsonValue | undefined): value is string {
  return typeof value === 'string' && value.length > 0;
}

/** The target without host names, paths, images, or settings: its name and the kind of its host, scheduler, and environment. */
export function summarizeTarget(target: JsonObject): JsonObject {
  const out: JsonObject = {};
  const name = target['name'];
  if (isNonEmptyString(name)) out['name'] = name;
  for (const part of ['host', 'scheduler', 'environment']) {
    const value = target[part];
    if (typeof value !== 'object' || value === null || Array.isArray(value)) continue;
    const kind = value['kind'];
    if (isNonEmptyString(kind)) out[part] = { kind };
  }
  return out;
}

function cleanArtifact(a: ArtifactDecl, path: string): ArtifactDecl {
  const out: ArtifactDecl = { id: a.id, kind: a.kind, path };
  if (a.selector !== undefined && a.selector !== null) out.selector = a.selector;
  if (a.format !== undefined && a.format !== null) out.format = a.format;
  return out;
}

/**
 * Builds the export of `record` in `version`, whose file is `<fileId>.json`. The checks run in the order of
 * `docs/agents/exp/run-format.md`, and the first to fail throws a {@link RunExportError} with that refusal's code: an id outside
 * the name rule, a run that has not finished, a record without the fingerprint (written before runs recorded it), a
 * path that is absolute or leaves the project, too many artifacts, inputs, or tests, no script, and a commit that is
 * missing from a clean tree or is not a full object id. Kotlin: `RunExportService.build`.
 */
export function buildRunExport(
  projectName: string,
  record: RunRecord,
  fileId: string,
  tests: readonly ProducerTest[],
  version: ExportVersion = EXPORT_FORMAT,
): RunExportDocument {
  const runId =
    record.run_id === undefined || record.run_id === null || record.run_id === ''
      ? fileId
      : record.run_id;
  requireName('project', exportProjectName(projectName));
  requireName('run id', runId);
  requireName('producer id', record.producer_id);
  if (!isTerminalState(record.state)) {
    throw new RunExportError(
      `Run '${runId}' is ${record.state}; only a finished, failed, or cancelled run can be exported.`,
      ExportRefusal.NOT_FINISHED,
    );
  }
  const inputsHash =
    record.inputs_hash !== undefined &&
    record.inputs_hash !== null &&
    !kotlinIsBlank(record.inputs_hash)
      ? record.inputs_hash
      : undefined;
  if (inputsHash === undefined) {
    throw new RunExportError(
      `Run '${runId}' has no fingerprint (it was recorded before runs kept one, or the hashes could not be computed). Run the producer again, then export that run.`,
      ExportRefusal.NO_FINGERPRINT,
    );
  }
  if (inputsHash.length > 256) {
    throw new RunExportError(
      `Run '${runId}' has an inputs hash longer than 256 characters.`,
      ExportRefusal.INPUTS_HASH_TOO_LONG,
    );
  }

  const recordArtifacts = record.artifacts ?? [];
  const artifacts = recordArtifacts.map((a) => {
    requireName('artifact id', a.id);
    return cleanArtifact(a, relativePath(`artifact '${a.id}' path`, a.path));
  });
  if (artifacts.length > 200) {
    throw new RunExportError(
      `Run '${runId}' declares ${artifacts.length} artifacts; the format allows 200.`,
      ExportRefusal.TOO_MANY_ARTIFACTS,
    );
  }
  const recordInputs = record.inputs ?? [];
  if (recordInputs.length > 1000) {
    throw new RunExportError(
      `Run '${runId}' declares ${recordInputs.length} inputs; the format allows 1000.`,
      ExportRefusal.TOO_MANY_INPUTS,
    );
  }
  const inputs = recordInputs.map((input) => relativePath('input', input));
  if (record.script === undefined || record.script === null || kotlinIsBlank(record.script)) {
    throw new RunExportError(
      `Run '${runId}' has no script recorded, so there is nothing to say about what ran. Run the producer again from the IDE.`,
      ExportRefusal.NO_SCRIPT,
    );
  }
  const script = relativePath('script', record.script);

  const inGit = record.in_git !== false;
  let commit: string | null;
  if (!inGit) commit = null;
  else if (record.produced_at_commit === undefined || record.produced_at_commit === null) {
    if (record.produced_dirty !== true) {
      throw new RunExportError(
        `Run '${runId}' has no commit and a clean tree: commit the project once and run the producer again.`,
        ExportRefusal.NO_COMMIT_CLEAN_TREE,
      );
    }
    commit = null;
  } else {
    const normalized = isNormalizedCommit(record.produced_at_commit);
    if (normalized === null) {
      throw new RunExportError(
        `Run '${runId}' records '${record.produced_at_commit}' as its commit, which is not a full object id (40 or 64 lower-case hex characters).`,
        ExportRefusal.BAD_COMMIT,
      );
    }
    commit = normalized;
  }
  if (tests.length > 100) {
    throw new RunExportError(
      `The producer declares ${tests.length} tests entries; the format allows 100.`,
      ExportRefusal.TOO_MANY_TESTS,
    );
  }

  const declared = new Set(artifacts.map((a) => a.id));
  const outputs: Record<string, string> = {};
  for (const [id, hash] of Object.entries(record.outputs_hash ?? {}))
    if (declared.has(id)) outputs[id] = hash;

  const repoRaw = record.repo_root?.replace(/\\/g, '/');
  const repo =
    repoRaw !== undefined &&
    repoRaw.length <= 500 &&
    !kotlinIsBlank(repoRaw) &&
    !repoRaw.startsWith('/') &&
    !DRIVE.test(repoRaw) &&
    !repoRaw.split('/').includes('..')
      ? repoRaw
      : undefined;
  const signature = record.env_signature;
  const env: { python_version?: string; deps_hash?: string } = {};
  if (signature?.python_version !== undefined && signature.python_version !== null)
    env.python_version = signature.python_version;
  if (signature?.deps_hash !== undefined && signature.deps_hash !== null)
    env.deps_hash = signature.deps_hash;
  const v2 = version === 'acadus-run/2';

  // Built key by key: the order of insertion is the order of the file.
  const run: Partial<RunExportDocument['run']> = {
    run_id: runId,
    exit_code: record.exit_code ?? 0,
  };
  if (record.timestamp !== undefined && record.timestamp !== null) run.timestamp = record.timestamp;
  if (record.duration_ms !== undefined && record.duration_ms !== null)
    run.duration_ms = record.duration_ms;
  if (Object.keys(env).length > 0) run.env_signature = env;
  run.timed_out = record.timed_out === true;
  run.cancelled = record.cancelled === true;
  run.in_git = inGit;
  if (repo !== undefined) run.repo = repo;
  if (v2) {
    run.runner = record.runner;
    run.state = record.state;
    if (record.experiment_id !== undefined && record.experiment_id !== null)
      run.experiment_id = record.experiment_id;
    const identity = record.environment_identity;
    if (
      identity !== undefined &&
      identity !== null &&
      identity.kind.length > 0 &&
      identity.identity.length > 0
    ) {
      run.environment_identity = { kind: identity.kind, identity: identity.identity };
    }
    if (record.target !== undefined && record.target !== null) {
      const summary = summarizeTarget(record.target);
      if (Object.keys(summary).length > 0) run.target = summary;
    }
    if (
      record.params !== undefined &&
      record.params !== null &&
      Object.keys(record.params).length > 0
    ) {
      run.params = record.params;
    }
    if (record.seed !== undefined && record.seed !== null) run.seed = record.seed;
  }

  const fingerprint: Partial<RunExportDocument['fingerprint']> = {
    producerId: record.producer_id,
    inputsHash,
    outputsHash: outputs,
    producedAtCommit: commit,
  };
  if (record.produced_at !== undefined && record.produced_at !== null)
    fingerprint.producedAtIso = record.produced_at;
  fingerprint.producedDirty = record.produced_dirty === true;
  if (v2) {
    fingerprint.fingerprintVersion = record.fingerprint_version ?? 2;
    if (
      record.patch_hash !== undefined &&
      record.patch_hash !== null &&
      record.patch_hash.length > 0
    ) {
      fingerprint.patchHash = record.patch_hash;
    }
  }

  return {
    format: version,
    project: exportProjectName(projectName),
    producer: { id: record.producer_id, script, inputs, artifacts },
    run: run as RunExportDocument['run'],
    fingerprint: fingerprint as RunExportDocument['fingerprint'],
    tests: tests.map((t) =>
      t.kb === undefined || t.kb === null
        ? { idea: t.idea, version: t.version }
        : { kb: t.kb, idea: t.idea, version: t.version },
    ),
  };
}
